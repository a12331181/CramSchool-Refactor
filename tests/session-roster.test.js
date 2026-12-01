const test = require('node:test')
const assert = require('node:assert/strict')
const { resolveSessionRoster, loadSessionMakeups } = require('../services/sessionRosterRules')
const startAt = new Date('2026-11-01T08:00:00Z')
const regular = (StudentId, extra = {}) => ({ id: StudentId + 10, StudentId, startsOn: '2026-10-01', endsOn: null, status: 'active', ...extra })
const makeup = (StudentId, AttendId, extra = {}) => ({ id: AttendId + 10, AttendId, state: 'scheduled', Attend: { id: AttendId, StudentId, status: 'excused' }, ...extra })
const resolve = input => resolveSessionRoster({ startAt, ...input })
test('regular and makeup-only students have separate eligibility; makeup does not create a formal enrollment', () => {
  const { entries } = resolve({ enrollments: [regular(1)], makeups: [makeup(2, 5)] })
  assert.deepEqual(entries.map(r => [r.studentId, r.formalCandidate, r.canMarkFormal, r.makeups.length, r.needsReview]), [[1,true,true,0,false],[2,false,false,1,false]])
})
test('same student with both roles or multiple original absences in one target is flagged, not counted as two eligible attendances', () => {
  const { entries } = resolve({ enrollments: [regular(1)], makeups: [makeup(1, 5), makeup(2, 6), makeup(2, 7)] })
  assert.equal(entries.length,2)
  assert.equal(entries[0].duplicateRole,true); assert.equal(entries[0].canMarkFormal,false)
  assert.equal(entries[1].makeupReview,true); assert.equal(entries[1].canMarkFormal,false)
})
test('legacy attendance without confirmed enrollment or mismatched enrollment id remains review-only', () => {
  const { entries } = resolve({ enrollments: [regular(1), regular(2, { startsOn: null })], attends: [{ StudentId: 1, EnrollmentId: 99 }, { StudentId: 3, EnrollmentId: null }] })
  assert.equal(entries.length,3); assert.ok(entries.every(r=>r.formalReview&&!r.canMarkFormal))
})
test('late joiner not a regular candidate; corrected or orphaned makeup is not silently granted eligibility', () => {
  const { entries, orphanCount } = resolve({ enrollments: [regular(1,{startsOn:'2026-11-01',startsAt:new Date(startAt.getTime()+1)})], makeups: [makeup(1,5,{Attend:{StudentId:1,status:'present'}}), makeup(2,6,{Attend:null})] })
  assert.equal(entries.length,1); assert.equal(entries[0].formalCandidate,false); assert.equal(entries[0].makeupReview,true); assert.equal(orphanCount,1)
})
test('shared makeup query keeps legacy source anomalies visible and reads within caller transaction', async () => {
  const tx = {}, Op = {in:Symbol('in')}, Attend = {}, row = makeup(1,5)
  const MakeupLesson = { findAll: async q => { assert.equal(q.transaction,tx); assert.equal(q.where.TargetCalendarId,4); assert.deepEqual(q.where.state[Op.in],['scheduled','completed']); assert.equal(q.include[0].required,false); return [row] } }
  assert.deepEqual(await loadSessionMakeups({MakeupLesson,Attend},4,Op,tx),[row]); assert.deepEqual(await loadSessionMakeups({MakeupLesson,Attend},null,Op,tx),[])
})

test('unexcused source requires persisted explicit exception; historical absent alone cannot grant eligibility', () => {
  const row=makeup(1,5,{Attend:{id:5,StudentId:1,status:'absent'}})
  assert.equal(resolve({makeups:[row]}).entries[0].makeupReview,true)
  assert.equal(resolve({makeups:[{...row,unexcusedApproved:true}]}).entries[0].makeupReview,false)
})
