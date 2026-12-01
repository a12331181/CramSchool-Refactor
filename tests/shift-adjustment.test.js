const test = require('node:test')
const assert = require('node:assert/strict')
const { createShiftService } = require('../services/shiftService')
const { parseDay, planDays } = require('../utils/shiftPlan')
const date = '2026-12-02', segments = parseDay('09:00-12:00,13:00-17:00')
function fixture({ prior = null, mode = 'flexible', status = 1, admin = true, auditFails = false } = {}) {
  const calls = [], tx = { LOCK: { UPDATE: 'UPDATE' }, async commit() { calls.push('commit') }, async rollback() { calls.push('rollback') } }
  const policy = { id: 5, TeacherId: 1, effectiveOn: '2026-12-01', mode }
  const check = opts => assert.equal(opts.transaction, tx)
  if (prior) prior = { ...prior, async update(v, opts) { check(opts); calls.push(v); return { ...this, ...v } } }
  const service = createShiftService({ now: () => new Date('2026-12-01T08:00:00Z'), sequelize: { transaction: async () => tx, query: async (sql, opts) => { check(opts); calls.push('lock'); return [[{ id: 1 }]] } },
    Teacher: { findByPk: async () => ({ status }) }, User: { findByPk: async () => ({ id: 2, isActive: true, isAdmin: admin, sessionVersion: 1 }) }, TeacherWorkPolicy: { findAll: async () => [policy] },
    TeacherShift: { findOne: async opts => { check(opts); assert.equal(opts.where.TeacherId, 1); return prior }, create: async (v, opts) => { check(opts); calls.push(v); return { id: 10, ...v } } },
    AuditLog: { create: async (v, opts) => { check(opts); calls.push(v); if (auditFails) throw Error('audit unavailable') } } })
  return { calls, policy, run: args => service.adjustDay({ teacherId: 1, actor: { id: 2, sessionVersion: 1 }, day: date, expectedId: 0, expectedVersion: 0, segments, reason: '臨時調整', ...args }) }
}
const prior = { id: 6, version: 2, TeacherWorkPolicyId: 3, ShiftTemplateId: 2, segments: parseDay('10:00-12:00'), source: 'template' }
test('flexible day can be created without template and worker respects manual marker', async () => {
  const f = fixture(); assert.equal((await f.run()).ok, true); const row = f.calls[1]; assert.equal(row.ShiftTemplateId, null); assert.equal(row.source, 'manual'); assert.equal(row.version, 0); assert.equal(f.calls[2].before, null); assert.equal(f.calls.at(-1), 'commit')
  const plan = planDays({ policy: f.policy, policies: [f.policy], template: { id: 8, startsOn: date, week: Array.from({ length: 7 }, () => []) }, existing: [row], start: date, end: date }); assert.equal(plan.rows.length, 0)
})
test('adjustment can clear or rebase existing schedule without losing audit history', async () => {
  const f = fixture({ prior }); assert.equal((await f.run({ expectedId: 6, expectedVersion: 2, segments: [] })).ok, true)
  assert.equal(f.calls[1].version, 3); assert.equal(f.calls[1].TeacherWorkPolicyId, 5); assert.equal(f.calls[2].before.ShiftTemplateId, 2); assert.deepEqual(f.calls[2].before.segments, prior.segments); assert.deepEqual(f.calls[2].after.segments, []); assert.equal(f.calls[2].reason, '臨時調整')
})
test('stale id or version and past date cannot write', async () => {
  for (const [f, args, code] of [[fixture({ prior }), {}, 'SHIFT_CHANGED'], [fixture({ prior }), { expectedId: 6, expectedVersion: 1 }, 'SHIFT_CHANGED'], [fixture(), { day: '2026-11-30' }, 'PAST_SHIFT'], [fixture(), { expectedVersion: 2147483647 }, 'INVALID_SHIFT']]) {
    assert.equal((await f.run(args)).code, code); assert.ok(f.calls.every(c => typeof c === 'string'))
  }
})
test('teaching only can clear legacy shifts but not add a shift; non-admin and inactive rejected', async () => {
  const f = fixture({ prior, mode: 'teaching_only' }); assert.equal((await f.run({ expectedId: 6, expectedVersion: 2 })).code, 'POLICY_UNAVAILABLE'); assert.equal((await f.run({ expectedId: 6, expectedVersion: 2, segments: [] })).ok, true)
  assert.equal((await fixture({ admin: false }).run()).code, 'FORBIDDEN'); assert.equal((await fixture({ status: 2 }).run()).code, 'TEACHER_UNAVAILABLE')
})
test('audit failure rolls back and missing reason or overlapping segments rejected', async () => {
  const f = fixture({ auditFails: true }); await assert.rejects(f.run(), /audit unavailable/); assert.equal(f.calls.at(-1), 'rollback'); assert.equal((await fixture().run({ segments: null })).code, 'INVALID_SHIFT'); assert.equal((await fixture().run({ reason: '' })).code, 'INVALID_SHIFT')
})
