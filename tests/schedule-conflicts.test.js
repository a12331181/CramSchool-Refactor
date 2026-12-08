const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { overlapWhere, overlaps, blockedDates } = require('../utils/scheduleInterval')
const { confirmationKey, confirmationAccepted, validEdit } = require('../utils/scheduleConflictConfirmation')
const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { parseTaipeiDateTime } = require('../utils/date')
const time = t => parseTaipeiDateTime(t)
const slot = (day, start, end) => ({ date: day, startAt: time(`${day}T${start}`), endAt: time(`${day}T${end}`), content: '' })
const first = slot('2026-12-01', '15:00', '16:00')
const second = slot('2026-12-02', '15:00', '16:00')
const op = Object.fromEntries(['lt','gt','ne','in','and','or'].map(k => [k, Symbol(k)]))
test('half-open intervals allow adjacency, and batch lists every blocked date', () => {
  assert.equal(overlaps(first, slot('2026-12-01', '16:00', '17:00')), false)
  assert.equal(overlaps(first, slot('2026-12-01', '14:59', '15:01')), true)
  assert.equal(overlaps(first, { startAt: first.endAt, endAt: first.startAt }), false)
  assert.deepEqual(blockedDates([second, first], [first, second, first]), ['2026-12-01', '2026-12-02'])
  assert.deepEqual(overlapWhere(op, first), { startAt: { [op.lt]: first.endAt }, endAt: { [op.gt]: first.startAt } })
})
const evidence = [{ studentId: 3, calendarId: 7, version: 1, start: '2026-12-01T07:00:00.000Z', end: '2026-12-01T08:00:00.000Z', requested: first.startAt.toISOString() }]
test('confirmation key binds exact proposed request, conflict versions and editing version', () => {
  const base = { courseId: 1, teacherId: 2, classroomId: 3, slots: [first], editing: { id: 9, version: 2 }, conflicts: evidence }
  const key = confirmationKey(base)
  for (const change of [{ teacherId: 4 }, { classroomId: 4 }, { courseId: 5 }, { slots: [{ ...first, content: 'new' }] }, { editing: { id: 9, version: 3 } }, { conflicts: [{ ...evidence[0], version: 2 }] }]) assert.notEqual(confirmationKey({ ...base, ...change }), key)
  assert.equal(confirmationAccepted(key, key, '家長已確認', 1), true)
  for (const reason of ['', '  ', 'a'.repeat(256), 'a\n']) assert.equal(confirmationAccepted(key, key, reason, 1), false)
  assert.equal(confirmationAccepted(key, 'stale', '已確認', 1), false)
  assert.equal(confirmationAccepted(key, key, '已確認', 0), false)
  assert.equal(validEdit({ id: 9, version: 2147483647 }), false)
})
test('schedule lock fails closed when row is missing', async () => {
  const tx = {}; await assert.rejects(lockScheduleWrites({ query: async (sql, opts) => { assert.match(sql, /FOR UPDATE/); assert.equal(opts.transaction, tx); return [[]] } }, tx))
  await lockScheduleWrites({ query: async () => [[{ id: 1 }]] }, tx)
})
function load(name, models, deps = {}) {
  const file = require.resolve('../services/' + name); delete require.cache[file]; const original = Module._load
  Module._load = function (name, parent, ...args) {
    if (parent?.filename === file) { if (name === '../models') return { SessionEnrollmentGrant: { findAll: async () => [] }, ...models }; if (name === 'sequelize') return { Op: op }; if (Object.hasOwn(deps, name)) return deps[name] }
    return original.call(this, name, parent, ...args)
  }
  try { return require(file) } finally { Module._load = original; delete require.cache[file] }
}
function fixture({ hard = [], warning = null, roomActive = true, existing = null, leaves = [], workPolicies = [{id:1,effectiveOn:'2000-01-01',mode:'teaching_only'}], shifts = [] } = {}) {
  const calls = []; const tx = { LOCK: { UPDATE: 'UPDATE' } }
  const room = { isActive: roomActive, hasBeenUsed: false, update: async (v, opts) => { assert.equal(opts.transaction, tx); calls.push(['room', v]) } }
  const models = { sequelize: { options: { timezone: '+00:00' }, query: async () => { calls.push('lock'); return [[{ id: 1 }]] } }, User: { findByPk: async () => ({ isActive: true, isAdmin: true, sessionVersion: 1 }) }, Course: { findByPk: async () => ({ isActive: true, TeacherId: 2 }) }, Teacher: { findByPk: async () => ({ status: require('../constants/teacherStatus').ACTIVE }) }, Classroom: { findByPk: async () => room }, TeacherLeaveRequest: {findAll:async()=>leaves,findOne:async()=>null},TeacherWorkPolicy:{findAll:async()=>workPolicies},TeacherShift:{findAll:async()=>shifts}, Calendar: { findAll: async () => hard, findOne: async () => existing, count: async () => 2, create: async () => { calls.push('create'); return { id: 6 } }, bulkCreate: async () => calls.push('bulk') }, AuditLog: { create: async (v, opts) => { assert.equal(opts.transaction, tx); calls.push(['audit', v]) } } }
  const service = load('calendarService', models, { '../utils/writeTransaction': { runWriteTransaction: (s,o,fn) => fn(tx) }, './teacherService': {}, './courseSessionEnrollmentRules': {}, './scheduleConflictService': { findStudentConflicts: async () => warning } })
  const single = extra => service.createCourseSession(1, { startAt: '2026-12-01T15:00', endAt: '2026-12-01T16:00', teacherId: 2, classroomId: 3, content: '', actorId: 2, actorSessionVersion: 1, ...extra })
  const batch = extra => service.createCourseSessionBatch(1, { dates: ['2026-12-02', '2026-12-01'], startTime: '15:00', endTime: '16:00', teacherId: 2, classroomId: 3, content: '', actorId: 2, actorSessionVersion: 1, ...extra })
  return { single, batch, calls }
}
test('single and batch reject invalid durations before touching database; disabled room cannot be scheduled', async () => {
  const f = fixture(); assert.equal((await f.single({ endAt: '2026-12-01T16:15' })).code, 'INVALID_DURATION'); assert.equal((await f.batch({ endTime: '16:15' })).code, 'INVALID_DURATION'); assert.deepEqual(f.calls, [])
  const g = fixture({ roomActive: false }); assert.equal((await g.single()).code, 'INVALID_ROOM'); assert.deepEqual(g.calls, ['lock'])
})
test('batch hard conflict rejects all dates before any write', async () => {
  const f = fixture({ hard: [first, second] }); const r = await f.batch(); assert.equal(r.code, 'TIME_CONFLICT'); assert.deepEqual(r.conflictDates, ['2026-12-01','2026-12-02']); assert.deepEqual(f.calls, ['lock'])
})
test('student conflict requires fresh key and reason; acceptance writes audit and permanent room marker', async () => {
  const f = fixture({ warning: { evidence, conflicts: evidence } }); const warning = await f.single(); assert.equal(warning.code, 'STUDENT_CONFLICT'); assert.deepEqual(f.calls, ['lock'])
  assert.equal((await f.single({ conflictKey: warning.key, actorId: 2 })).code, 'STUDENT_CONFLICT')
  assert.equal((await f.single({ conflictKey: warning.key, conflictReason: '已確認', actorId: 2, classroomId: 4 })).code, 'STUDENT_CONFLICT')
  assert.equal((await f.single({ conflictKey: warning.key, conflictReason: '已確認', actorId: 2 })).ok, true)
  assert.equal(f.calls.filter(c => c === 'create').length, 1); const audit = f.calls.find(c => c[0] === 'audit')[1]; assert.equal(audit.reason, '已確認'); assert.equal(audit.actorId, 2); assert.deepEqual(f.calls.at(-1), ['room', { hasBeenUsed: true }])
})
test('student overlap considers existing approved makeup membership even without regular enrollment', async () => {
  const s = load('scheduleConflictService', { Calendar: { findAll: async () => [{ id: 7, CourseId: 4, version: 1, startAt: first.startAt, endAt: first.endAt, Course: { name: 'B班' } }] }, Course: {}, Enrollment: { findAll: async q => q.where.CourseId===1 ? [{id:1,StudentId:3,startsOn:'2020-01-01',status:'active'}] : [] }, MakeupLesson: { findAll: async q => q.where.TargetCalendarId===7 ? [{id:1,AttendId:2,state:'scheduled',version:0,Attend:{StudentId:3,status:'excused'}}] : [] }, Attend: { findAll: async () => [] }, Student: { findAll: async () => [{ id: 3, name: '學生' }] } }, { './courseSessionEnrollmentRules': { getCandidateEnrollmentWhere: () => ({}), getConfirmedSessionEnrollment: () => null } })
  const result = await s.findStudentConflicts(1, [first], {}, 9); assert.equal(result.evidence[0].studentId, 3); assert.equal(result.evidence[0].version, 1); assert.equal(result.conflicts[0].start, '2026-12-01 15:00')
})

test('calendar writes block approved leave and require fresh workforce confirmation', async () => {
  const leave = { ...first, id: 1, version: 0, status: 'approved' }
  const hard = fixture({ leaves: [leave] }); assert.equal((await hard.batch()).code,'TEACHER_LEAVE_CONFLICT'); assert.deepEqual(hard.calls,['lock'])
  const soft = fixture({ leaves: [{...leave,status:'pending'}] }); const warning=await soft.single(); assert.equal(warning.code,'SCHEDULE_WARNING'); assert.equal((await soft.single({conflictKey:warning.key,conflictReason:'已確認'})).ok,true); assert.equal(soft.calls.find(c=>c[0]==='audit'&&c[1].action==='workforce_conflict_override')[1].reason,'已確認')
})

test('standalone conflict roster uses assigned makeup students rather than anchor class enrollment',async()=>{
 const other={id:7,CourseId:4,sessionKind:'standalone_makeup',version:0,startAt:first.startAt,endAt:first.endAt,Course:{name:'B班'}}
 let assigned=[]
 const s=load('scheduleConflictService',{Calendar:{findAll:async()=>[other]},Course:{},Enrollment:{findAll:async q=>{assert.equal(q.where.CourseId,1);return[{id:1,StudentId:3,startsOn:'2020-01-01',status:'active'}]}},MakeupLesson:{findAll:async()=>assigned},Attend:{findAll:async()=>[]},Student:{findAll:async()=>[{id:3,name:'學生'}]}})
 assert.equal(await s.findStudentConflicts(1,[first],{}),null)
 assigned=[{id:1,AttendId:2,state:'scheduled',Attend:{StudentId:3,status:'excused'}}]
 assert.equal((await s.findStudentConflicts(1,[first],{})).evidence[0].studentId,3)
})

// An ambiguous roster cannot be overridden as an ordinary scheduling warning.
test('schedule overlap fails closed for ambiguous enrollment or orphan attendance and binds roster evidence',async()=>{
 const other={id:7,CourseId:4,sessionKind:'regular',status:'scheduled',TeacherId:9,version:0,startAt:first.startAt,endAt:first.endAt,Course:{name:'B班'}}
 const period={id:1,StudentId:3,startsOn:'2020-01-01',status:'active'}
 let otherPeriods=[{...period,id:2},{...period,id:3}],attends=[]
 const s=load('scheduleConflictService',{Calendar:{findAll:async()=>[other]},Course:{},Enrollment:{findAll:async q=>q.where.CourseId===1?[period]:otherPeriods},MakeupLesson:{findAll:async()=>[]},Attend:{findAll:async()=>attends},Student:{findAll:async()=>[{id:3,name:'學生'}]}})
 assert.equal((await s.findStudentConflicts(1,[first],{}))?.requiresReview,true)
 otherPeriods=[];attends=[{id:9,StudentId:3,EnrollmentId:99,status:'present'}]
 assert.equal((await s.findStudentConflicts(1,[first],{}))?.requiresReview,true)
 otherPeriods=[{...period,id:2}];attends=[]
 const before=await s.findStudentConflicts(1,[first],{});assert.equal(before.evidence[0].studentId,3)
 otherPeriods=[{...period,id:4}]
 const after=await s.findStudentConflicts(1,[first],{});assert.notDeepEqual(before.evidence,after.evidence)
})
test('ambiguous scheduling evidence cannot be accepted by submitting a warning token',async()=>{
 const f=fixture({warning:{requiresReview:true}})
 assert.equal((await f.single({conflictKey:'anything',conflictReason:'確認'})).code,'STUDENT_ROSTER_REQUIRES_REVIEW')
 assert.deepEqual(f.calls,['lock'])
})
