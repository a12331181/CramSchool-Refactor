const test = require('node:test')
const assert = require('node:assert/strict')
const { parseDay, validWeek, displayDay, monthWindow, workerHorizon, planDays } = require('../utils/shiftPlan')
const { createShiftService } = require('../services/shiftService')
const week = Array.from({ length: 7 }, (_, i) => i === 1 || i === 2 ? parseDay('09:00-17:00/12:00-13:00') : [])
const policy = { id: 3, TeacherId: 1, effectiveOn: '2026-11-01', mode: 'fixed' }
const template = { id: 4, TeacherWorkPolicyId: 3, startsOn: '2026-11-01', generatedThrough: null, week }
test('weekly segments and breaks use ordered nonoverlapping minutes; overnight rejected', () => {
  assert.deepEqual(parseDay('13:00-17:00,09:00-12:00'), [{ start: 540, end: 720, breaks: [] }, { start: 780, end: 1020, breaks: [] }])
  assert.equal(displayDay(parseDay('09:00-17:00/12:00-13:00')), '09:00-17:00/12:00-13:00')
  assert.deepEqual(parseDay('23:00-24:00'), [{ start: 1380, end: 1440, breaks: [] }])
  for (const bad of ['23:00-01:00', '09:00-12:00,11:00-14:00', '09:00-17:00/08:00-10:00', '09:00-17:00/12:00-14:00/13:00-15:00', '24:00-24:00', '09:60-12:00']) assert.equal(parseDay(bad), null, bad)
  const empty = Array.from({ length: 7 }, () => [])
  assert.equal(validWeek(empty, 'fixed'), false); assert.equal(validWeek(empty, 'flexible'), true); assert.equal(validWeek(week, 'teaching_only'), false)
})
test('calendar month boundaries handle leap year and December rollover', () => {
  assert.deepEqual(monthWindow('2028-02'), { start: '2028-02-01', end: '2028-02-29' })
  assert.equal(monthWindow('2026-13'), null); assert.equal(workerHorizon('2026-12-01'), '2027-01-31')
})
test('generation preserves existing zero-day and manually adjusted rows; reports stale policy and stops at next version', () => {
  const next = { ...policy, id: 5, effectiveOn: '2026-11-05' }
  const existing = [{ workDate: '2026-11-02', TeacherWorkPolicyId: 3, source: 'manual', segments: [] }, { workDate: '2026-11-03', TeacherWorkPolicyId: 1 }]
  const plan = planDays({ policy, template, policies: [policy, next], existing, start: '2026-11-01', end: '2026-11-06' })
  assert.deepEqual(plan.rows.map(r => r.workDate), ['2026-11-01', '2026-11-04']); assert.deepEqual(plan.mismatches, ['2026-11-03']); assert.deepEqual(plan.rows[0].segments, [])
})
function fixture({ status = 1, actor = { id: 2, isActive: true, isAdmin: true, sessionVersion: 7 }, failWrite = false, withTemplate = true } = {}) {
  const rows = [], calls = [], t = { ...template }, teacher = { id: 1, name: 'Teacher', status, UserId: 8 }
  t.update = async (changes, opts) => { assert.equal(opts.transaction, tx); Object.assign(t, changes); calls.push('cursor') }
  const tx = { LOCK: { UPDATE: 'UPDATE' }, commit: async () => calls.push('commit'), rollback: async () => calls.push('rollback') }
  const between = Symbol('between')
  const service = createShiftService({ now: () => new Date('2026-11-30T16:01:00Z'), Op: { between },
    sequelize: { transaction: async () => tx, query: async (sql, opts) => { assert.equal(opts.transaction, tx); calls.push('lock'); return [[{ id: 1 }]] } },
    Teacher: { findByPk: async () => teacher, findAll: async () => [teacher] }, User: { findByPk: async () => actor },
    TeacherWorkPolicy: { findAll: async () => [policy] }, ShiftTemplate: { findOne: async () => withTemplate ? t : null, findAll: async () => [t], create: async values => { calls.push(values); return { id: 4 } } },
    TeacherShift: { findAll: async opts => { const [start, end] = opts.where.workDate[between]; return rows.filter(r => r.workDate >= start && r.workDate <= end) }, bulkCreate: async (values, opts) => { assert.equal(opts.transaction, tx); if (failWrite) throw Error('write failed'); rows.push(...values); calls.push('write') } },
    AuditLog: { create: async v => calls.push(v) } })
  return { service, t, rows, calls, actor }
}
test('worker catches up bounded ranges, persists cursor and reruns without duplicate dates', async () => {
  const f = fixture(); assert.equal((await f.service.generateTeacher(1)).created, 62); assert.equal(f.t.generatedThrough, '2027-01-01'); assert.equal((await f.service.generateTeacher(1)).created, 30); assert.equal(f.t.generatedThrough, '2027-01-31'); assert.equal((await f.service.generateTeacher(1)).created, 0); assert.equal(new Set(f.rows.map(r => r.workDate)).size, 92); assert.equal(f.rows.find(r => r.workDate === '2026-11-02').segments[0].start, 540)
})
test('manual month generation does not skip worker backlog; it cannot overwrite existing dates', async () => {
  const f = fixture(); assert.equal((await f.service.generateTeacher(1, { actor: f.actor, month: '2026-12' })).created, 31); assert.equal(f.t.generatedThrough, null)
  assert.equal((await f.service.generateTeacher(1, { actor: f.actor, month: '2026-12' })).created, 0); assert.equal((await f.service.generateTeacher(1)).created, 31); assert.equal(f.rows.length, 62)
})
test('leave or resignation prevents generation; stale administrator cannot force generation', async () => {
  const leave = fixture({ status: 2 }); assert.equal((await leave.service.generateTeacher(1)).skipped, true); assert.equal(leave.rows.length, 0)
  const left = fixture({ status: 3 }); assert.equal((await left.service.generateTeacher(1)).code, 'TEACHER_UNAVAILABLE')
  const f = fixture(); assert.equal((await f.service.generateTeacher(1, { actor: { ...f.actor, sessionVersion: 6 }, month: '2026-12' })).code, 'FORBIDDEN'); assert.equal(f.rows.length, 0)
})
test('failed insertion rolls back and cannot advance cursor', async () => {
  const f = fixture({ failWrite: true }); await assert.rejects(f.service.generateTeacher(1), /write failed/); assert.equal(f.t.generatedThrough, null); assert.equal(f.calls.at(-1), 'rollback')
})
test('template setup requires current or future policy and never backdates creation', async () => {
  const f = fixture({ withTemplate: false }); const result = await f.service.configure({ teacherId: 1, actor: f.actor, policyId: 3, week, reason: '確認範本' }); assert.equal(result.ok, true); assert.equal(f.calls.find(c => c?.TeacherWorkPolicyId === 3).startsOn, '2026-12-01')
  const existing = fixture(); assert.equal((await existing.service.configure({ teacherId: 1, actor: existing.actor, policyId: 3, week, reason: '確認範本' })).code, 'TEMPLATE_EXISTS')
})
test('only owner or admin may read shifts; registry contains real lazy job', async () => {
  const f = fixture(); assert.equal(await f.service.list(1, '2026-12', { id: 9, isActive: true }), null); assert.equal(await f.service.list(1, '2026-12', { id: 8, isActive: false }), null)
  assert.equal((await f.service.list(1, '2026-12', { id: 8, isActive: true })).templates.length, 0); assert.equal((await f.service.list(1, '2026-12', f.actor)).templates.length, 1)
  assert.ok(require('../jobs/registry').some(j => j.name === 'generate-teacher-shifts' && typeof j.run === 'function'))
})
