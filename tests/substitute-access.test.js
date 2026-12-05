const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { attendancePermissions, hasSessionPersonalAccess, canEditScheduledSession, canCompleteScheduledSession } = require('../policies/sessionAccess')
const { createResourceScope, studentIds } = require('../policies/resourceScope')
const { getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')
const actual = { teacherId: 7, isAdmin: false }, owner = { teacherId: 6, isAdmin: false }, admin = { isAdmin: true }
const startAt = new Date('2026-12-01T08:00:00Z'), endAt = new Date('2026-12-01T09:00:00Z')
const formal = { id: 8, CourseId: 3, TeacherId: 7, status: 'scheduled', startAt, endAt, version: 0 }
const minute = 60000
const shift = (date, minutes, extra = 0) => new Date(date.getTime() + minutes * minute + extra)
test('substitute personal scope starts 24h before and ends at end plus 30m; cancelled, reassigned or completed sessions grant no personal access', () => {
  assert.equal(hasSessionPersonalAccess(actual, formal, shift(startAt, -1440)), true)
  assert.equal(hasSessionPersonalAccess(owner, formal, startAt), false)
  assert.equal(hasSessionPersonalAccess(actual, formal, shift(endAt,30)), false)
  assert.equal(hasSessionPersonalAccess(actual, formal, shift(startAt,-1440,-1)), false)
  assert.equal(hasSessionPersonalAccess(actual, formal, endAt), true)
  for (const edit of [{ TeacherId: 6 }, { status: 'cancelled' }, { status: 'completed' }, { startAt: null }]) assert.equal(hasSessionPersonalAccess(actual, { ...formal, ...edit }, startAt), false)
})
test('attendance window inclusive edges, no owner override, after window teacher read-only', () => {
  for (const now of [shift(startAt, -30), startAt, endAt, shift(endAt, 30)]) assert.equal(attendancePermissions(actual, formal, true, now).canCreate, true)
  for (const now of [shift(startAt, -30, -1), shift(endAt, 30, 1)]) assert.equal(attendancePermissions(actual, formal, true, now).canUpdate, false)
  assert.equal(attendancePermissions(owner, formal, true, startAt).canCreate, false)
  assert.equal(attendancePermissions(actual, formal, false, startAt).canUpdate, false)
  assert.equal(attendancePermissions(actual, { ...formal, status: 'completed' }, true, endAt).canUpdate, false)
  assert.equal(attendancePermissions(admin, { ...formal, status: 'cancelled' }, true, endAt).canUpdate, false)
})
test('admin without teacher can record in window, late creation requires reason, completed correction only', () => {
  assert.deepEqual(attendancePermissions(admin, formal, true, startAt), { canCreate: true, canUpdate: true, lateReasonRequired: false })
  assert.deepEqual(attendancePermissions(admin, formal, true, shift(endAt, 31)), { canCreate: true, canUpdate: true, lateReasonRequired: true })
  assert.deepEqual(attendancePermissions(admin, { ...formal, status: 'completed' }, true, shift(endAt, 31)), { canCreate: false, canUpdate: true, lateReasonRequired: false })
  assert.equal(attendancePermissions(admin, formal, false, startAt).canUpdate, false)
})
test('started assignments cannot be rewritten and completion waits until end plus 30 minutes', () => {
  assert.equal(canEditScheduledSession(formal, shift(startAt, 0, -1)), true)
  assert.equal(canEditScheduledSession(formal, startAt), false)
  assert.equal(canCompleteScheduledSession(formal, shift(endAt, 30, -1)), false)
  assert.equal(canCompleteScheduledSession(formal, shift(endAt, 30)), true)
  assert.equal(canCompleteScheduledSession({ ...formal, status: 'cancelled' }, shift(endAt, 31)), false)
})
test('resource scope rechecks actual session status, teacher and exact enrollment before granting personal data', async () => {
  const session = { ...formal }; const viewer = { id: 5, isActive: true, isAdmin: false }
  const scope = createResourceScope({ SessionEnrollmentGrant:{findAll:async()=>[]}, Op: { ne: Symbol(), gt: Symbol() }, Teacher: { findAll: async () => [{ id: 7 }] }, Course: { findAll: async () => [] },
    Calendar: { findAll: async () => [session] }, Enrollment: { findAll: async () => [
      { CourseId: 3, StudentId: 2, startsOn: '2026-12-01', startsAt: shift(startAt, -10), endsOn: null, status: 'active' },
      { CourseId: 3, StudentId: 3, startsOn: '2026-12-01', startsAt: shift(startAt, 10), endsOn: null, status: 'active' }
    ] }, MakeupLesson: { findAll: async () => [] }, Student: { findAll: async q => q.where.id.map(id => ({ id })) } })
  assert.deepEqual(studentIds(await scope(viewer, shift(startAt, -30))), [2])
  assert.deepEqual(studentIds(await scope(viewer, shift(endAt,30))), [])
  session.TeacherId = 6; assert.deepEqual(studentIds(await scope(viewer, startAt)), [])
  session.TeacherId = 7; session.status = 'cancelled'; assert.deepEqual(studentIds(await scope(viewer, startAt)), [])
})
function load(name, models, deps = {}) {
  const file = require.resolve('../services/' + name); delete require.cache[file]; const original = Module._load
  const Op = Object.fromEntries(['gt','gte','lt','lte','in','ne','or','and'].map(k => [k, Symbol(k)]))
  Module._load = function (request, parent, ...rest) {
    if (request === 'sequelize') return { Op, col: x => x, fn: () => ({}), where: () => ({}), literal: x => x, UniqueConstraintError: class extends Error {} }
    if (parent?.filename === file) { if (request === '../models') return { SessionEnrollmentGrant: { findAll: async () => [] }, ...models }; if (Object.hasOwn(deps, request)) return deps[request] }
    return original.call(this, request, parent, ...rest)
  }
  try { return require(file) } finally { Module._load = original; delete require.cache[file] }
}
function attendanceFixture({ isAdmin = false, teacherId = 7, active = true, version = 3, phase = 'current', status = 'scheduled', courseActive = true, lateJoin = false, compensation = {}, existing = false, standalone=false, grant=false } = {}) {
  const calls = [], tx = { LOCK: { UPDATE: 'UPDATE' } }, now = new Date()
  const begin = shift(now, phase === 'early' ? 1500 : phase === 'late' ? -180 : -15), end = shift(begin, 60)
  const session = { ...formal, startAt: begin, endAt: end, status, Course: { id: 3, isActive: courseActive }, Teacher: { UserId: 5 } }
  if(standalone)session.sessionKind='standalone_makeup'
  const period = { id: 12, CourseId: 3, StudentId: 2, startsOn: getTaipeiDate(shift(begin, lateJoin ? 1 : -10)), startsAt: shift(begin, lateJoin ? 1 : -10), endsOn: null, status: 'active' }
  const grants = grant ? [{id:7, CalendarId:8, CourseId:3, StudentId:2, EnrollmentId:12, calendarVersion:0, startAt:begin,endAt:end,Enrollment:period}] : []
  const attend = { id: 9, StudentId: 2, EnrollmentId: 12, status: 'absent', reason: '', version: 0, isAttend: false, update: async (v,o) => { assert.equal(o.transaction, tx); calls.push(['update', v]); Object.assign(attend, v) } }
  const service = load('attendanceService', {
    sequelize: { transaction: fn => fn(tx), query: async (sql, o) => { assert.equal(o.transaction, tx); calls.push('lock'); return [[{ id: 1 }]] } },
    User: { findByPk: async (id, q) => { if (q.transaction) { assert.equal(q.lock, 'UPDATE'); calls.push('user') } return { id, isAdmin, isActive: active, sessionVersion: version } } },
    Teacher: { findAll: async q => { calls.push('teacher'); return [{ id: teacherId }] } }, Course: { findByPk: async () => ({ isActive: courseActive }) },
    Calendar: { findOne: async q => { calls.push(['calendar', q.where]); return session } }, Student: { findByPk: async () => ({ id: 2 }), findAll: async q => q.where.id[Object.getOwnPropertySymbols(q.where.id)[0]].map(id => ({ id })) },
    SessionEnrollmentGrant: {findAll:async()=>grants},
    Enrollment: { findAll: async () => [period, { ...period, id: 13, StudentId: 3, startsOn: null, startsAt: null }].filter(r => r.StudentId === 2) },
    Attend: { findOne: async q => q.where.id || existing ? attend : null, findAll: async () => [attend], create: async (v,o) => { assert.equal(o.transaction, tx); calls.push(['create', v]); return { id: 9 } } },
    MakeupLesson: {findOne:async()=>compensation.makeup,findAll:async()=>compensation.roster??[]}, TuitionLeaveReview: {findOne:async()=>compensation.review}, TuitionBillItem: {findOne:async()=>compensation.credit},
    AuditLog: { create: async (v,o) => { assert.equal(o.transaction, tx); calls.push(['audit', v]) } }
  }, { './teacherService': {} })
  const rosterKey = require('../services/rosterVersion').rosterKey(session, 2, require('../services/sessionEnrollmentGrantRules').mergeSessionGrants([period], grants, session), compensation.roster ?? [])
  const input = { rosterKey, courseId: 3, calendarId: 8, studentId: 2, userId: 5, sessionVersion: 3, calendarStartAt: begin.toISOString(), calendarEndAt: end.toISOString(), status: 'present' }
  return { service, calls, roster: () => service.getAttendanceRoster({courseId:3,calendarId:8,userId:5}), record: extra => service.recordAttendance({ ...input, ...extra }), update: extra => service.updateAttendance({ ...input, attendId: 9, attendVersion: 0, correctionReason: '核對後更正', ...extra }) }
}
test('attendance write rechecks locked user version and actual teacher; owner, revoked session and late joiner cannot create', async () => {
  for (const args of [{ teacherId: 6 }, { active: false }, { version: 4 }, { phase: 'late' }, { status: 'cancelled' }, { courseActive: false }, { lateJoin: true }]) {
    const f = attendanceFixture(args); assert.equal((await f.record()).ok, false); assert.ok(!f.calls.some(c => c[0] === 'create'))
  }
  const f = attendanceFixture(); assert.equal((await f.record()).created, true)
  assert.deepEqual(f.calls.slice(0, 3), ['lock', 'user', 'teacher']); assert.equal(f.calls.find(c => c[0] === 'calendar')[1].TeacherId, 7)
  assert.equal(f.calls.find(c => c[0] === 'create')[1].recordedBy, 5)
})
test('admin delegate and late supplement create audit in same transaction; no teacher association required', async () => {
  const f = attendanceFixture({ isAdmin: true }); assert.equal((await f.record()).created, true)
  assert.ok(!f.calls.includes('teacher')); assert.equal(f.calls.find(c => c[0] === 'audit')[1].reason, '管理員代點名')
  const late = attendanceFixture({ isAdmin: true, phase: 'late' }); assert.equal((await late.record()).code, 'CORRECTION_REASON_REQUIRED')
  assert.equal((await late.record({ correctionReason: '核對紙本後補登' })).created, true); assert.equal(late.calls.find(c => c[0] === 'audit')[1].reason, '核對紙本後補登')
})
test('admin can correct completed active session; teacher cannot and closed course stays read-only', async () => {
  for (const args of [{ status: 'completed' }, { phase: 'late' }, { isAdmin: true, status: 'completed', courseActive: false }]) assert.equal((await attendanceFixture(args).update()).ok, false)
  const f = attendanceFixture({ isAdmin: true, status: 'completed', phase: 'late' }); assert.equal((await f.update()).changed, true)
  assert.equal(f.calls.find(c => c[0] === 'audit')[1].reason, '核對後更正')
})
function scheduleFixture({ diaryCount=0, actor = { isAdmin: true, isActive: true, sessionVersion: 3 }, current = null, approvedLeave = null, makeups = [] } = {}) {
  const calls = [], tx = { LOCK: { UPDATE: 'UPDATE' } }
  const db = { options: { timezone: '+00:00' }, query: async () => [[{ id: 1 }]], transaction: async fn => fn(tx) }
  const service = load('calendarService', { Diary:{count:async()=>diaryCount},sequelize: db, User: { findByPk: async (id,q) => { assert.equal(q.lock, 'UPDATE'); return actor } },
    Course: { findByPk: async () => ({ id: 3, isActive: true, TeacherId: 6 }) }, Teacher: { findByPk: async () => ({ status: 1 }) }, Classroom: {},
    TeacherLeaveRequest:{findAll:async()=>[],findOne:async()=>approvedLeave},TeacherWorkPolicy:{findAll:async()=>[{id:1,effectiveOn:'2000-01-01',mode:'teaching_only'}]},TeacherShift:{findAll:async()=>[]}, Calendar: { findAll: async () => [], findOne: async () => current, create: async v => { calls.push(['create', v]); return { id: 8 } }, count: async () => 1 },
    MakeupLesson: {findAll:async()=>makeups}, Attend: { count: async () => 0, findAll: async () => [] }, Enrollment: { findAll: async () => [] }, TuitionBillItem: { findOne: async () => null }, AuditLog: { create: async (v,o) => { assert.equal(o.transaction, tx); calls.push(['audit', v]) } }
  }, { './teacherService': {}, './scheduleConflictService': { findStudentConflicts: async () => null }, '../utils/writeTransaction': { runWriteTransaction: (s,o,fn) => fn(tx) } })
  const future = shift(new Date(), 1440); future.setSeconds(0, 0); const form = d => formatTaipeiDateTime(d).replace(' ', 'T')
  const input = { startAt: form(future), endAt: form(shift(future, 60)), teacherId: 7, classroomId: null, content: '', actorId: 5, actorSessionVersion: 3 }
  return { calls, service, save: extra => service.createCourseSession(3, { ...input, ...extra }) }
}
test('only current admin can assign substitute; new assignment audited without rewriting owner', async () => {
  for (const actor of [{ isAdmin: false, isActive: true, sessionVersion: 3 }, { isAdmin: true, isActive: false, sessionVersion: 3 }, { isAdmin: true, isActive: true, sessionVersion: 4 }]) {
    const f = scheduleFixture({ actor }); assert.equal((await f.save()).code, 'FORBIDDEN'); assert.deepEqual(f.calls, [])
  }
  const f = scheduleFixture(); assert.equal((await f.save()).ok, true)
  assert.equal(f.calls.find(c => c[0] === 'create')[1].TeacherId, 7)
  assert.equal(f.calls.find(c => c[0] === 'audit')[1].action, 'substitute_assigned'); assert.equal(f.calls.find(c => c[0] === 'audit')[1].after.ownerTeacherId, 6)
})
test('started session cannot be reassigned; future edit preserves old teacher in audit', async () => {
  const now = new Date(); const started = { ...formal, TeacherId: 6, startAt: shift(now, -5), endAt: shift(now, 55), update: async () => assert.fail('started lesson changed') }
  assert.equal((await scheduleFixture({ current: started }).save({ editing: { id: 8, version: 0 } })).code, 'SESSION_CHANGED')
  const future = { ...formal, TeacherId: 6, startAt: shift(now, 1440), endAt: shift(now, 1500), update: async v => Object.assign(future, v) }
  const f = scheduleFixture({ current: future }); assert.equal((await f.save({ editing: { id: 8, version: 0 } })).ok, true)
  const audit = f.calls.find(c => c[0] === 'audit')[1]; assert.equal(audit.action, 'teacher_reassigned'); assert.equal(audit.before.TeacherId, 6); assert.equal(audit.after.TeacherId, 7); assert.equal(audit.after.version, 1)
})

test('cancellation requires current admin and audits the original actual teacher', async () => {
  const current = { ...formal, update: async v => Object.assign(current, v) }
  const f = scheduleFixture({ current })
  assert.equal((await f.service.cancelCourseSession(3, 8, { actorId: 5, actorSessionVersion: 2 })).code, 'FORBIDDEN')
  assert.equal(current.status, 'scheduled')
  assert.equal((await f.service.cancelCourseSession(3, 8, { actorId: 5, actorSessionVersion: 3 })).changed, true)
  assert.equal(current.status, 'cancelled')
  assert.equal(f.calls.find(c => c[0] === 'audit')[1].before.TeacherId, 7)
  assert.equal(hasSessionPersonalAccess(actual, current, startAt), false)
})
test('completion service enforces the post-session buffer and current admin', async () => {
  const now = new Date(); const current = { ...formal, startAt: shift(now, -70), endAt: shift(now, -10), update: async v => Object.assign(current, v) }
  const f = scheduleFixture({ current })
  assert.equal((await f.service.completeCourseSession(3, 8, { actorId: 5, actorSessionVersion: 3 })).code, 'CALENDAR_NOT_ENDED')
  current.startAt = shift(now, -105); current.endAt = shift(now, -45)
  assert.equal((await f.service.completeCourseSession(3, 8, { actorId: 5, actorSessionVersion: 2 })).code, 'FORBIDDEN')
  assert.equal((await f.service.completeCourseSession(3, 8, { actorId: 5, actorSessionVersion: 3 })).changed, true)
  assert.equal(current.status, 'completed')
})

test('unresolved approved leave blocks completion inside schedule write transaction', async () => {
  const now = new Date(); const current = { ...formal, startAt: shift(now,-105), endAt:shift(now,-45), update: async () => assert.fail('conflicting session completed') }
  const f=scheduleFixture({current,approvedLeave:{id:6}}); assert.equal((await f.service.completeCourseSession(3,8,{actorId:5,actorSessionVersion:3})).code,'TEACHER_LEAVE_CONFLICT')
})

test('attendance correction cannot invalidate an existing compensation reservation', async () => {
  for (const compensation of [{makeup:{state:'scheduled'}},{review:{decision:'approved',attendVersion:0}},{credit:{id:1}}]) {
    const f=attendanceFixture({isAdmin:true,compensation}); assert.equal((await f.update()).code,'COMPENSATION_RESERVED'); assert.ok(!f.calls.some(c=>c[0]==='update'))
  }
})
test('regular point entry and correction reject a student with a makeup assignment in the same session', async () => {
  const f=attendanceFixture({isAdmin:true,compensation:{roster:[{AttendId:18,state:'scheduled',Attend:{StudentId:2,status:'excused'}}]}})
  assert.equal((await f.record()).code,'ROSTER_REQUIRES_REVIEW'); assert.equal((await f.update()).code,'ROSTER_REQUIRES_REVIEW')
  assert.ok(!f.calls.some(c=>['create','update'].includes(c[0])))
})
test('scheduled or legacy manually completed makeup cannot silently satisfy target session completion', async () => {
  const now = new Date(); const current = { ...formal, startAt: shift(now,-105), endAt:shift(now,-45), update:async()=>assert.fail('unverified makeup completed') }
  for(const state of ['scheduled','completed']) {
    const f=scheduleFixture({current,makeups:[{AttendId:18,state,Attend:{StudentId:2,status:'excused'}}]})
    assert.equal((await f.service.completeCourseSession(3,8,{actorId:5,actorSessionVersion:3})).code,'MAKEUP_ATTENDANCE_REQUIRES_REVIEW')
  }
})

test('authorized roster shows makeup-only students without creating regular rows; admin sees source links', async () => {
  const compensation={roster:[{AttendId:18,state:'scheduled',Attend:{StudentId:3,status:'excused'}}]}
  const admin=await attendanceFixture({isAdmin:true,compensation}).roster()
  assert.deepEqual(admin.students.map(r=>r.id),[2]); assert.deepEqual(admin.makeups.map(r=>r.id),[3]); assert.equal(admin.makeupPendingCount,1); assert.deepEqual(admin.makeups[0].sources,[{attendId:18}])
  const teacher=await attendanceFixture({compensation}).roster(); assert.deepEqual(teacher.makeups[0].sources,[])
  assert.equal(await attendanceFixture({teacherId:6,compensation}).roster(),null)
})

test('teacher creation is audited; duplicate identical request is read-only and different result is rejected', async () => {
  const f = attendanceFixture(); assert.equal((await f.record()).created, true)
  assert.equal(f.calls.find(c=>c[0]==='audit')[1].reason,'實際授課教師點名')
  const g = attendanceFixture({existing:true}); assert.deepEqual(await g.record({status:'absent'}),{ok:true,created:false})
  assert.equal((await g.record()).code,'ATTEND_ALREADY_EXISTS'); assert.ok(!g.calls.some(c=>['audit','create'].includes(c[0])))
})
test('correction version cannot overflow signed INT', async () => {
  const f=attendanceFixture(); assert.equal((await f.update({attendVersion:2147483647})).code,'INVALID_INPUT'); assert.deepEqual(f.calls,[])
})

test('standalone ordinary attendance writes and ordinary session move cannot bypass makeup-only protections',async()=>{
 for(const isAdmin of [true,false]){const f=attendanceFixture({standalone:true,isAdmin,existing:true});assert.equal((await f.record()).ok,false);assert.equal((await f.update()).ok,false);assert.ok(!f.calls.some(c=>['create','update','audit'].includes(c[0])))}
 const now=new Date(), current={...formal,sessionKind:'standalone_makeup',startAt:shift(now,1440),endAt:shift(now,1500),update:async()=>assert.fail('standalone overwritten')}
 const f=scheduleFixture({current});assert.equal((await f.save({editing:{id:8,version:0}})).code,'SESSION_CHANGED');assert.deepEqual(f.calls,[])
})

 test('missing and stale roster keys reject before formal attendance writes', async()=>{
  for(const rosterKey of [undefined, 'wrong']) {
    const f=attendanceFixture(); assert.equal((await f.record({rosterKey})).code,'ROSTER_CHANGED'); assert.ok(!f.calls.some(c=>c[0]==='create'))
    const g=attendanceFixture({isAdmin:true}); assert.equal((await g.update({rosterKey})).code,'ROSTER_CHANGED'); assert.ok(!g.calls.some(c=>c[0]==='update'))
  }
 })

test('single-session grant provides substitute personal access only during the actual assignment', async () => {
  const session={...formal,sessionKind:'regular'}
  const enrollment={id:12,CourseId:3,StudentId:3,startsOn:'2026-12-01',startsAt:shift(startAt,10),endsOn:null,status:'active'}
  const grant={id:1,CalendarId:8,CourseId:3,StudentId:3,EnrollmentId:12,calendarVersion:0,startAt,endAt,Enrollment:enrollment}
  const viewer={id:5,isActive:true,isAdmin:false}
  const scope=createResourceScope({Op:{ne:Symbol(),gt:Symbol(),in:Symbol()},Teacher:{findAll:async()=>[{id:7}]},Course:{findAll:async()=>[]},
    Calendar:{findAll:async()=>[session]},Enrollment:{findAll:async()=>[enrollment]},SessionEnrollmentGrant:{findAll:async()=>[grant]},
    MakeupLesson:{findAll:async()=>[]},Student:{findAll:async q=>q.where.id.map(id=>({id}))}})
  assert.deepEqual(studentIds(await scope(viewer,shift(startAt,15))),[3])
  assert.deepEqual(studentIds(await scope(viewer,shift(endAt,30))),[])
  session.version=1;assert.deepEqual(studentIds(await scope(viewer,shift(startAt,15))),[])
  session.version=0;session.TeacherId=6;assert.deepEqual(studentIds(await scope(viewer,shift(startAt,15))),[])
})

test('actual teacher may record a granted session using the real enrollment id', async () => {
  const f = attendanceFixture({lateJoin:true,grant:true})
  assert.equal((await f.record()).created,true)
  assert.equal(f.calls.find(c=>c[0]==="create")[1].EnrollmentId,12)
})

test('cancellation cannot destroy linked diary history',async()=>{const current={...formal,update:async()=>assert.fail('must not cancel')};const f=scheduleFixture({current,diaryCount:1});assert.equal((await f.service.cancelCourseSession(3,8,{actorId:5,actorSessionVersion:3})).code,'CALENDAR_HAS_DIARY')})

test('direct attendance roster cannot disclose names before the 24-hour window or after cancellation', async()=>{
  assert.equal(await attendanceFixture({phase:'early'}).roster(),null)
  assert.equal(await attendanceFixture({status:'cancelled'}).roster(),null)
  const historical=await attendanceFixture({phase:'late'}).roster(); assert.ok(historical); assert.equal(historical.canCreate,false); assert.equal(historical.canUpdate,false)
})
