const test = require('node:test')
const assert = require('node:assert/strict')
const { createAccountLifecycleService } = require('../services/accountLifecycleService')
const { canChangeAccount, nextSessionVersion, sessionIdentity, matchesSessionIdentity, readReason } = require('../utils/accountLifecycle')
const migration = require('../migrations/20261126010000-add-account-lifecycle')

function fixture({ failAudit = false, secondAdmin = true } = {}) {
  const calls = []
  const data = [{ id: 1, isAdmin: true, isActive: true, sessionVersion: 1 },
    { id: 2, isAdmin: secondAdmin, isActive: true, sessionVersion: 1 },
    { id: 3, isAdmin: false, isActive: false, sessionVersion: 4 }]
  const teacher = { id: 11, UserId: 2, status: 1 }
  const tx = { LOCK: { UPDATE: 'update' } }
  const instance = row => Object.assign({}, row, { async update(updates, opts) {
    assert.equal(opts.transaction, tx); Object.assign(row, updates); Object.assign(this, updates); calls.push('update')
  } })
  const Op = { or: Symbol('or'), in: Symbol('in') }
  const service = createAccountLifecycleService({ Op, Transaction: { ISOLATION_LEVELS: { READ_COMMITTED: 'rc' } },
    sequelize: {
      async transaction(options, callback) {
        assert.equal(options.isolationLevel, 'rc'); calls.push('begin')
        const snapshots = structuredClone(data); const oldTeacher = { ...teacher }
        try { const value = await callback(tx); calls.push('commit'); return value } catch (error) {
          data.forEach((row, i) => Object.assign(row, snapshots[i])); Object.assign(teacher, oldTeacher); calls.push('rollback'); throw error
        }
      },
      async query(sql, opts) { assert.match(sql, /AccountWrites.*FOR UPDATE/); assert.equal(opts.transaction, tx); calls.push('lock'); return [[{ id: 1 }]] }
    },
    User: { async findAll(opts) {
      assert.equal(opts.lock, 'update'); assert.equal(opts.transaction, tx); assert.deepEqual(opts.order, [['id', 'ASC']]); calls.push('users')
      const ids = opts.where[Op.or][1].id[Op.in]
      return data.filter(row => row.isAdmin || ids.includes(row.id)).map(instance)
    } },
    Teacher: { async findByPk(id, opts) { if (opts.transaction) assert.equal(opts.lock, 'update'); return id === teacher.id ? instance(teacher) : null },
      async findOne(opts) { assert.equal(opts.transaction, tx); return opts.where.UserId === teacher.UserId && opts.where.status === teacher.status ? instance(teacher) : null } },
    AuditLog: { async create(entry, opts) { assert.equal(opts.transaction, tx); assert.ok(entry.reason); assert.ok(!Object.hasOwn(entry.before, 'password')); calls.push('audit'); if (failAudit) throw Error('audit failed') } }
  })
  return { service, data, teacher, calls }
}

test('session identity rejects legacy, disabled, version mismatch and overflow', () => {
  const user = { id: 1, isActive: true, sessionVersion: 2 }
  assert.deepEqual(sessionIdentity(user), { id: 1, version: 2 })
  assert.equal(matchesSessionIdentity(user, 1), false)
  assert.equal(matchesSessionIdentity(user, { id: 1, version: 1 }), false)
  assert.equal(matchesSessionIdentity(user, { id: 1, version: 2 }), true)
  assert.equal(matchesSessionIdentity({ ...user, isActive: false }, { id: 1, version: 2 }), false)
  assert.throws(() => nextSessionVersion({ sessionVersion: 2147483647 }))
  assert.equal(readReason('  '), null)
})
test('last effective admin cannot be disabled or demoted; inactive admin does not count', async () => {
  const f = fixture()
  f.data[1].isActive = false
  for (const field of ['isAdmin', 'isActive']) {
    assert.deepEqual(await f.service.changeAccount({ actorId: 1, userId: 1, field, value: false, reason: 'test' }), { ok: false, code: 'LAST_ADMIN' })
  }
  assert.equal(canChangeAccount(f.data[0], f.data, { isActive: false }), false)
  assert.ok(!f.calls.includes('update'))
})
test('account changes use shared lock, audit and increment revocation version', async () => {
  const f = fixture()
  const change = value => f.service.changeAccount({ actorId: 1, userId: 2, field: 'isActive', value, reason: 'test' })
  assert.deepEqual(await change(false), { ok: true })
  assert.deepEqual(f.calls, ['begin', 'lock', 'users', 'update', 'audit', 'commit'])
  assert.equal(f.data[1].sessionVersion, 2)
  assert.deepEqual(await change(true), { ok: true })
  assert.equal(f.data[1].sessionVersion, 3)
  assert.equal(matchesSessionIdentity(f.data[1], { id: 2, version: 1 }), false)
  assert.deepEqual(await f.service.changeAccount({ actorId: 2, userId: 2, field: 'isAdmin', value: false, reason: 'test' }), { ok: true })
  assert.equal(f.data[1].sessionVersion, 4)
})
test('resignation disables account, returning does not automatically enable it', async () => {
  const f = fixture()
  const change = status => f.service.updateTeacher({ actorId: 1, teacherId: 11, updates: { status }, reason: 'test' })
  assert.deepEqual(await change(3), { ok: true })
  assert.equal(f.teacher.status, 3); assert.equal(f.data[1].isActive, false)
  assert.equal((await f.service.changeAccount({ actorId: 1, userId: 2, field: 'isActive', value: true, reason: 'test' })).code, 'TEACHER_LEFT')
  assert.deepEqual(await change(1), { ok: true })
  assert.equal(f.data[1].isActive, false)
  assert.equal((await f.service.changeAccount({ actorId: 1, userId: 2, field: 'isActive', value: true, reason: 'test' })).ok, true)
})
test('resigning last admin and stale or unauthorized actor are blocked', async () => {
  const f = fixture()
  f.data[0].isActive = false
  assert.equal((await f.service.updateTeacher({ actorId: 2, teacherId: 11, updates: { status: 3 }, reason: 'test' })).code, 'LAST_ADMIN')
  assert.equal(f.teacher.status, 1)
  assert.equal((await f.service.changeAccount({ actorId: 1, userId: 2, field: 'isAdmin', value: false, reason: 'test' })).code, 'FORBIDDEN')
  assert.equal((await f.service.changeAccount({ actorId: 2, userId: 3, field: 'isAdmin', value: true, reason: 'test' })).code, 'ACCOUNT_DISABLED')
})
test('audit failure rolls back teacher and account changes in transaction simulation', async () => {
  const f = fixture({ failAudit: true })
  await assert.rejects(f.service.updateTeacher({ actorId: 1, teacherId: 11, updates: { status: 3 }, reason: 'test' }), /audit failed/)
  assert.equal(f.teacher.status, 1); assert.equal(f.data[1].isActive, true); assert.equal(f.data[1].sessionVersion, 1)
  assert.equal(f.calls.at(-1), 'rollback')
})
test('migration preflight aborts before DDL when all administrators are resigned', async () => {
  const calls = []
  await assert.rejects(migration.up({ sequelize: { async query(sql) { calls.push(sql); return [[{ id: 1, resigned: 1 }]] } } }), /有效管理員/)
  assert.equal(calls.length, 1)
  assert.match(calls[0], /^SELECT/)
})
test('migration down refuses to discard account lifecycle history', async () => {
  await assert.rejects(migration.down({ sequelize: { async query() { return [[{ id: 1 }]] } } }), /禁止直接移除/)
})
