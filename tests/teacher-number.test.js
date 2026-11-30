const test = require('node:test')
const assert = require('node:assert/strict')
const { isTeacherNumber, nextTeacherNumber } = require('../utils/teacherNumber')
const { inspectNumberRows } = require('../database/migrationHelpers/teacherNumbers')
const migration = require('../migrations/20261126010400-prefix-teacher-numbers')
function fixture({ width = 10, rows = [{ id: 2, userNo: '2026001007', teacherCount: 1 }], index = true, failUpdate = false } = {}) {
  const events = []
  let data = rows.map(r => ({ ...r }))
  const db = { async query(sql, opts = {}) {
    events.push(sql)
    if (sql.startsWith('SELECT VERSION')) return [[{ version: '8.0.36' }]]
    if (sql.includes('information_schema.COLUMNS')) return [[{ dataType: 'char', width, nullable: 'YES', defaultValue: null, charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci', extra: '', comment: '' }]]
    if (sql.includes('information_schema.STATISTICS')) return [index ? [{ indexName: 'uq_users_user_no', nonUnique: 0, ordinal: 1, columnName: 'userNo', subPart: null }] : []]
    if (sql.includes('FROM Users u')) return [data.filter(r => r.userNo !== null).map(r => ({ ...r }))]
    if (sql.startsWith('ALTER TABLE')) { width = 11; return [] }
    if (sql.includes('AccountWrites')) return [[{ id: 1 }]]
    if (sql.startsWith('UPDATE Users')) { assert.ok(opts.transaction); if (!failUpdate) data = data.map(r => ({ ...r, userNo: r.userNo?.length === 10 ? 'T' + r.userNo : r.userNo })); return [] }
    throw Error('Unexpected SQL')
  }, async transaction(fn) { const old = data; try { return await fn({}) } catch(e) { data = old; throw e } } }
  return { db, events, data: () => data }
}
test('new teacher numbers preserve year school serial and counter high water', () => {
  assert.equal(isTeacherNumber('T2026001007'), true); assert.equal(isTeacherNumber('2026001007'), false)
  assert.equal(isTeacherNumber('T2026001007\n'), false)
  assert.deepEqual(nextTeacherNumber(2026, '001', 12, 'T2026001007'), { userNo: 'T2026001013', nextNumber: 13 })
  assert.equal(nextTeacherNumber(2026, '001', 2, 'T2026001007').nextNumber, 8)
  assert.throws(() => nextTeacherNumber(2026, '001', 999, null), /用完/)
  assert.throws(() => nextTeacherNumber(2026, '001', 1, 'T2026002009'))
})
test('preflight refuses malformed numbers, nonteachers and canonical collisions', () => {
  const rows = [{ id: 1, userNo: '2026001001', teacherCount: 0 }, { id: 2, userNo: 'bad', teacherCount: 1 }, { id: 3, userNo: '2026001003', teacherCount: 1 }, { id: 4, userNo: 'T2026001003', teacherCount: 1 }, { id: 5, userNo: null, teacherCount: 0 }]
  assert.deepEqual(inspectNumberRows(rows, 11).issues.map(i => i.code), ['NOT_UNIQUE_TEACHER', 'INVALID_NUMBER', 'NUMBER_COLLISION'])
})
test('migration expands then converts existing values without assigning NULLs or changing counters', async () => {
  const f = fixture({ rows: [{ id: 1, userNo: null, teacherCount: 0 }, { id: 2, userNo: '2026001007', teacherCount: 1 }] })
  await migration.up({ sequelize: f.db }); assert.deepEqual(f.data().map(r => r.userNo), [null, 'T2026001007'])
  assert.equal(f.events.filter(s => s.startsWith('ALTER TABLE')).length, 1)
  assert.ok(!f.events.some(s => /UserNoCounters/.test(s)))
  await migration.up({ sequelize: f.db }); assert.equal(f.events.filter(s => s.startsWith('ALTER TABLE')).length, 1)
  await assert.rejects(migration.down(), /不可直接 undo/)
})
test('migration stops before DDL for bad ownership, malformed numbers or missing unique index', async () => {
  for (const f of [fixture({ rows: [{ id: 1, userNo: '2026001001', teacherCount: 0 }] }), fixture({ rows: [{ id: 1, userNo: 'invalid', teacherCount: 1 }] }), fixture({ index: false })]) {
    await assert.rejects(migration.up({ sequelize: f.db })); assert.ok(f.events.every(s => s.startsWith('SELECT')))
  }
})
test('failed conversion verification aborts DML; expanded schema can be inspected on retry', async () => {
  const f = fixture({ failUpdate: true }); await assert.rejects(migration.up({ sequelize: f.db }), /轉換後驗證失敗/); assert.equal(f.data()[0].userNo, '2026001007')
})
