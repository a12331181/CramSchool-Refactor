const test = require('node:test')
const assert = require('node:assert/strict')
const { effectivePolicy, validatePolicy } = require('../utils/workPolicy')
const { createWorkPolicyService } = require('../services/workPolicyService')
const today = '2026-12-01'
const values = { effectiveOn: today, mode: 'fixed', lateTolerance: 0, earlyTolerance: 0 }
test('effective policy is inclusive on start and next version replaces it; unknown stays unknown', () => {
  const rows = [{ id: 2, effectiveOn: '2026-12-05' }, { id: 1, effectiveOn: today }]
  assert.equal(effectivePolicy(rows, '2026-11-30'), null)
  assert.equal(effectivePolicy(rows, today).id, 1)
  assert.equal(effectivePolicy(rows, '2026-12-05').id, 2)
  assert.equal(effectivePolicy(rows, '2026-02-30'), null)
})
test('strict dates, modes, and reminder-only integer tolerance', () => {
  assert.equal(validatePolicy(values, today), null)
  for (const bad of [{ effectiveOn: '2026-02-30' }, { mode: 'salary' }, { lateTolerance: -1 }, { earlyTolerance: '0' }, { earlyTolerance: 1441 }]) assert.equal(validatePolicy({ ...values, ...bad }, today), 'INVALID_POLICY')
  assert.equal(validatePolicy({ ...values, effectiveOn: '2026-11-30' }, today), 'POLICY_DATE_CONFLICT')
  assert.equal(validatePolicy(values, today, values), 'POLICY_DATE_CONFLICT')
  assert.equal(validatePolicy({ ...values, effectiveOn: '2026-12-02' }, today, values), null)
})
function fixture({ actor = { isActive: true, isAdmin: true, sessionVersion: 3 }, teacher = { status: 1 }, latest = null, auditFails = false } = {}) {
  const calls = [], tx = { LOCK: { UPDATE: 'UPDATE' }, async commit() { calls.push('commit') }, async rollback() { calls.push('rollback') } }
  const check = opts => assert.equal(opts.transaction, tx)
  const service = createWorkPolicyService({ now: () => new Date('2026-11-30T16:01:00Z'),
    sequelize: { transaction: async () => tx, query: async (sql, opts) => { check(opts); assert.match(sql, /ScheduleWrites/); calls.push('lock'); return [[{ id: 1 }]] } },
    User: { findByPk: async (id, opts) => { check(opts); calls.push('actor'); return actor } }, Teacher: { findByPk: async (id, opts) => { check(opts); calls.push('teacher'); return teacher } },
    TeacherWorkPolicy: { findOne: async opts => { check(opts); return latest }, create: async (data, opts) => { check(opts); calls.push(data); return { id: 8 } } },
    AuditLog: { create: async (data, opts) => { check(opts); calls.push(data); if (auditFails) throw Error('audit unavailable') } } })
  return { calls, run: overrides => service.append({ ...values, teacherId: 1, actorId: 2, sessionVersion: 3, expectedLatestId: 0, reason: '新制度', ...overrides }) }
}
test('append locks, rechecks administrator session, and writes audit atomically', async () => {
  const f = fixture(); assert.deepEqual(await f.run(), { ok: true, id: 8 }); assert.deepEqual(f.calls.slice(0, 3), ['lock', 'actor', 'teacher']); assert.equal(f.calls[3].effectiveOn, today); assert.equal(f.calls[4].reason, '新制度'); assert.equal(f.calls.at(-1), 'commit')
})
test('stale session, non-admin, resigned teacher and stale policy fail without writing', async () => {
  for (const [f, override, code] of [[fixture(), { sessionVersion: 4 }, 'FORBIDDEN'], [fixture({ actor: { isActive: true, isAdmin: false, sessionVersion: 3 } }), {}, 'FORBIDDEN'], [fixture({ teacher: { status: 3 } }), {}, 'TEACHER_UNAVAILABLE'], [fixture({ latest: { id: 9, effectiveOn: today } }), {}, 'POLICY_CHANGED']]) {
    assert.equal((await f.run(override)).code, code); assert.equal(f.calls.at(-1), 'rollback'); assert.ok(f.calls.every(c => typeof c === 'string'))
  }
})
test('audit failure rolls back policy instead of committing partial change', async () => {
  const f = fixture({ auditFails: true }); await assert.rejects(f.run(), /audit unavailable/); assert.equal(f.calls.at(-1), 'rollback'); assert.ok(!f.calls.includes('commit'))
})
