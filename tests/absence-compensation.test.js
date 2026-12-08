const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { compensationState, readCompensation } = require('../services/absenceCompensationRules')
function load(name, models, deps = {}) {
  const file = require.resolve('../services/' + name)
  delete require.cache[file]
  const original = Module._load
  const Op = Object.fromEntries(['gt','gte','lt','lte','in','ne','or','and','between'].map(k => [k, Symbol(k)]))
  Module._load = function (request, parent, ...rest) {
    if (parent?.filename === file) {
      if (request === 'sequelize') return { Op, Transaction: { ISOLATION_LEVELS: { READ_COMMITTED: 'READ COMMITTED' } }, UniqueConstraintError: class extends Error {}, ValidationError: class extends Error {} }
      if (request === '../models') return { SessionEnrollmentGrant: { findAll: async () => [] }, ...models }
      if (Object.hasOwn(deps, request)) return deps[request]
    }
    return original.call(this, request, parent, ...rest)
  }
  try { return require(file) } finally { Module._load = original; delete require.cache[file] }
}
const a = { id: 4, version: 2, status: 'excused', reason: '請假', StudentId: 3, CalendarId: 5, EnrollmentId: 12 }
const approved = { id: 9, attendVersion: 2, decision: 'approved', reason: '核准' }
const reserved = { id: 8, AttendId: 4, state: 'scheduled', version: 1, TargetCalendarId: 6 }
const listed = { id: 10, TuitionBillId: 11 }
function fixture({ makeup = null, review = null, credit = null, actor = { id: 1, isActive: true, isAdmin: true, sessionVersion: 3 }, originalStatus = 'completed', targetEnrollments = [], targetMakeups = [], targetAttends = [], overlapAttends = [], sourceStatus = 'excused', overlaps = [], standaloneTarget=false, failAttempt=false, leftStudent=false } = {}) {
  const source = {...a,status:sourceStatus}
  const calls = [], tx = { LOCK: { UPDATE: 'UPDATE' } }
  const original = { id: 5, CourseId: 7, TeacherId: 2, version:0,status: originalStatus, startAt: new Date('2020-11-10T08:00:00Z'), endAt: new Date('2020-11-10T09:00:00Z') }
  const future = { id: 6, CourseId: 8, TeacherId: 2, version:0,status: 'scheduled', startAt: new Date(Date.now()+3600000), endAt: new Date(Date.now()+7200000) }
  if (standaloneTarget) Object.assign(future,{sessionKind:'standalone_makeup',ClassroomId:2})
  const room={id:2,isActive:true,hasBeenUsed:false,update:async(v,o)=>{assert.equal(o.transaction,tx);calls.push(['room',v])}}
  const row = makeup && { ...makeup, update: async (v,o) => { assert.equal(o.transaction, tx); calls.push(['update', v]) } }
  const models = {
    sequelize: { options: { timezone: '+00:00' }, transaction: async fn => fn(tx), query: async (sql,o) => { assert.match(sql, /ScheduleWrites/); assert.equal(o.transaction, tx); calls.push('lock'); return [[{id:1}]] } },
    User: { findByPk: async () => actor }, Attend: { findByPk: async () => source, findOne: async () => source, findAll: async q => q.where.CalendarId===6 ? targetAttends : overlapAttends }, Student: { findByPk: async () => ({ id:3, status:leftStudent?2:1 }) },
    Teacher:{findByPk:async()=>({status:1})},Classroom:{findByPk:async()=>room},TeacherLeaveRequest:{findAll:async()=>[],findOne:async()=>null},TeacherWorkPolicy:{findAll:async()=>[{id:1,mode:'teaching_only',effectiveOn:'2020-01-01'}]},TeacherShift:{findAll:async()=>[]},
    Calendar: { findAll: async()=>overlaps, create:async(v,o)=>{assert.equal(o.transaction,tx);calls.push(['calendar',v]);return {...v,id:77}}, findByPk: async id => id === 5 ? original : future, findOne: async () => original }, Course: { findByPk: async () => ({isActive:true}) },
    Enrollment: { findAll: async q => q.where.CourseId === 7 ? [{id:12,StudentId:3,startsOn:'2020-11-01',status:leftStudent?'ended':'active',endsOn:leftStudent?'2020-12-01':null}] : targetEnrollments },
    MakeupLesson: { findAll:async()=>targetMakeups, findOne: async q => { assert.equal(q.transaction,tx); return row }, create: async(v,o) => { assert.equal(o.transaction,tx); calls.push(['create',v]); return {id:8} } },
    MakeupAttempt:{findOne:async()=>null,create:async(v,o)=>{assert.equal(o.transaction,tx); if(failAttempt)throw Error('attempt creation failed');calls.push(['attempt',v]); return {...v,id:10,update:async(data,o)=>{assert.equal(o.transaction,tx);calls.push(['attemptUpdate',data])}}}},
    TuitionLeaveReview: { findOne: async q => { assert.equal(q.transaction,tx); return review }, create: async (v,o) => { assert.equal(o.transaction,tx); calls.push(['review',v]) } },
    TuitionBillItem: { findOne: async q => { assert.equal(q.transaction,tx); return credit } },
    AuditLog: { create: async (v,o) => { assert.equal(o.transaction,tx); calls.push(['audit',v]) } }
  }
  const m = load('makeupService', models)
  const b = load('tuitionBillService', models, Object.fromEntries(['referenceNumberService','tuitionCourseChargeService','tuitionPaymentAllocationService','tuitionPaymentStateService','tuitionPricingService','tuitionRefundService','tuitionReportService'].map(s=>['./'+s,{}])))
  return { calls, update: (extra,existingTransaction=null) => m.update({ attendId:4, attendVersion:2, version:makeup?.version??0, state:'scheduled', targetId:6, actorId:1, actorSessionVersion:3, reason:'確認補課安排',confirmCrossClass:true,...extra },existingTransaction), tx, review: extra=>b.recordPreviousMonthLeaveReview({ studentId:3,billingMonth:'2020-12',attendId:4,attendVersion:2,reviewId:review?.id??0,decision:'approved',reason:'核准',actorId:1,...extra }) }
}
test('pending, scheduled, completed and unknown makeup states reserve compensation; closed releases it', () => {
  for(const state of ['pending','scheduled','completed','unknown']) assert.equal(compensationState(a,{makeup:{state}}).makeupReserved,true)
  assert.equal(compensationState(a,{makeup:{state:'closed'}}).makeupReserved,false)
})
test('current approval and any active bill item reserve credit; stale approval alone does not', () => {
  assert.equal(compensationState(a,{review:approved}).creditReserved,true)
  assert.equal(compensationState(a,{review:{...approved,attendVersion:1}}).creditReserved,false)
  assert.equal(compensationState(a,{review:{...approved,decision:'rejected'},credit:listed}).creditReserved,true)
  assert.equal(compensationState(a,{makeup:reserved,credit:listed}).conflict,true)
})
test('makeup write rejects approved or listed credit under schedule lock; writes neither decision nor audit', async () => {
  for(const options of [{review:approved},{credit:listed},{review:{...approved,attendVersion:1},credit:listed}]) {
    const f=fixture(options); assert.equal(await f.update(),false); assert.deepEqual(f.calls,['lock'])
  }
})
test('credit approval refuses reserved makeup; rejection may release reservation when no bill item exists', async () => {
  const f=fixture({makeup:reserved}); assert.equal((await f.review()).code,'MAKEUP_RESERVED'); assert.deepEqual(f.calls,['lock'])
  assert.equal((await f.review({decision:'rejected'})).ok,true); assert.equal(f.calls.at(-1)[0],'review')
  const g=fixture({credit:listed,review:approved}); assert.equal((await g.review({decision:'rejected'})).code,'LEAVE_CREDIT_ALREADY_IN_USE'); assert.deepEqual(g.calls,['lock'])
})
test('decision requires current admin, reason, ended original and future target; completed records cannot be overwritten', async () => {
  for(const options of [{actor:{isActive:true,isAdmin:false,sessionVersion:3}},{actor:{isActive:true,isAdmin:true,sessionVersion:4}},{originalStatus:'cancelled'},{makeup:{...reserved,state:'completed'}}]) {
    const f=fixture(options); assert.equal(await f.update(),false); assert.deepEqual(f.calls,['lock'])
  }
  const f=fixture(); assert.equal(await f.update({reason:''}),false); assert.equal(await f.update({state:'completed'}),false); assert.deepEqual(f.calls,[])
})
test('allowed decision saves audit in same transaction; closing pending makeup does not release listed credit', async () => {
  const f=fixture(); assert.equal(await f.update(),true); assert.equal(f.calls[0],'lock'); assert.equal(f.calls[1][0],'create'); assert.equal(f.calls[2][0],'attempt'); assert.equal(f.calls[3][0],'audit'); assert.equal(f.calls[3][1].after.AttendId,4)
  const g=fixture({makeup:reserved,credit:listed}); assert.equal(await g.update({state:'closed'}),true); assert.equal(g.calls.find(c=>c[0]==='update')[1].state,'closed'); assert.equal(g.calls.find(c=>c[0]==='audit')[1].before.TargetCalendarId,6); assert.equal(g.calls.find(c=>c[0]==='attemptUpdate')[1].state,'cancelled')
})
test('target assignment rejects regular or uncertain target enrollment, prior target attendance and duplicate makeup', async () => {
  const targetEnrollment = {id:13,StudentId:3,startsOn:'2000-01-01',status:'active'}
  for (const options of [{targetEnrollments:[targetEnrollment]},{targetEnrollments:[{...targetEnrollment,startsOn:null}]},{targetAttends:[{StudentId:3,EnrollmentId:13}]},{targetMakeups:[{AttendId:99,state:'scheduled',Attend:{StudentId:3,status:'excused'}}]}]) {
    const f=fixture(options); assert.equal(await f.update(),false); assert.deepEqual(f.calls,['lock'])
  }
})

test('unexcused absence needs explicit approval and a current source version; closing needs no exception', async () => {
  const f=fixture({sourceStatus:'absent'}); assert.equal(await f.update(),false); assert.equal(await f.update({approveUnexcused:true,attendVersion:1}),false)
  assert.equal(await f.update({approveUnexcused:true}),true); assert.equal(f.calls.find(c=>c[0]==='create')[1].unexcusedApproved,true)
  const g=fixture({sourceStatus:'absent'}); assert.equal(await g.update({state:'closed'}),true); assert.equal(g.calls.find(c=>c[0]==='create')[1].unexcusedApproved,false)
})

test('cross-class requires explicit confirmation; assignment creates versioned attempt without marking attendance',async()=>{
  const f=fixture();assert.equal(await f.update({confirmCrossClass:false}),false);assert.deepEqual(f.calls,['lock'])
  assert.equal(await f.update(),true);const a=f.calls.find(c=>c[0]==='attempt')[1];assert.equal(a.state,'assigned');assert.equal(a.attendVersion,2);assert.equal(a.assignmentVersion,1);assert.equal(a.attendanceStatus,undefined)
})

test('overlapping ordinary enrollment requires current conflict digest and explicit reason before writes',async()=>{
  const other={id:21,CourseId:7,TeacherId:9,ClassroomId:10,status:'scheduled',version:0,startAt:new Date(Date.now()+3600000),endAt:new Date(Date.now()+7200000)}
  const f=fixture({overlaps:[other]});const warning=await f.update();assert.equal(warning.requiresStudentConfirmation,true);assert.deepEqual(f.calls,['lock'])
  assert.equal((await f.update({studentConflictKey:warning.key})).requiresStudentConfirmation,true)
  other.version++
  const changed=await f.update({studentConflictKey:warning.key,studentConflictReason:'家長確認'});assert.equal(changed.requiresStudentConfirmation,true);assert.notEqual(changed.key,warning.key)
  assert.equal(await f.update({studentConflictKey:changed.key,studentConflictReason:'家長確認'}),true)
  assert.equal(f.calls.at(-1)[1].after.studentConflictOverride.reason,'家長確認')
  const invalid=fixture({overlaps:[{...other,endAt:null}]});assert.equal(await invalid.update(),false)
})

const standalone={teacherId:2,classroomId:2,startAt:'2099-01-01T14:00',endAt:'2099-01-01T15:00',content:'分數補課'}
test('standalone creation and first assignment use same locked transaction, no formal enrollment write',async()=>{
  const f=fixture();assert.equal(await f.update({targetId:null,standalone}),true)
  const calendar=f.calls.find(c=>c[0]==='calendar')[1],lesson=f.calls.find(c=>c[0]==='create')[1],attempt=f.calls.find(c=>c[0]==='attempt')[1]
  assert.equal(calendar.sessionKind,'standalone_makeup');assert.equal(calendar.CourseId,7);assert.equal(lesson.TargetCalendarId,77);assert.equal(attempt.CalendarId,77);assert.equal(attempt.StudentId,3);assert.equal(f.calls.find(c=>c[0]==='room')[1].hasBeenUsed,true)
  const g=fixture({review:approved});assert.equal(await g.update({targetId:null,standalone}),false);assert.deepEqual(g.calls,['lock'])
  const h=fixture({failAttempt:true});await assert.rejects(h.update({targetId:null,standalone}),/attempt creation failed/)
})
test('standalone shared destination ignores anchor enrollment but still rejects duplicate student and requires cross-class confirmation',async()=>{
 const opts={standaloneTarget:true,targetEnrollments:[{id:13,StudentId:3,startsOn:'2000-01-01',status:'active'}]}
 const f=fixture({...opts,targetMakeups:[{AttendId:99,state:'scheduled',Attend:{StudentId:99,status:'excused'}}]});assert.equal(await f.update(),true)
 for(const g of [fixture({...opts,targetMakeups:[{AttendId:99,state:'scheduled',Attend:{StudentId:3,status:'excused'}}]}),fixture({...opts,targetAttends:[{StudentId:3,EnrollmentId:13}]})]){assert.equal(await g.update(),false);assert.deepEqual(g.calls,['lock'])}
 assert.equal(await fixture(opts).update({confirmCrossClass:false}),false)
})

// The lifecycle service must compose the existing makeup transition, not open an independent transaction.
test('departure can reuse validated cancellation in its own transaction',async()=>{
 const f=fixture({makeup:reserved});assert.equal(await f.update({state:'pending'},f.tx),true)
 assert.equal(f.calls.find(c=>c[0]==='attemptUpdate')[1].state,'cancelled')
 assert.equal(f.calls.find(c=>c[0]==='update')[1].state,'pending')
 assert.equal(f.calls.find(c=>c[0]==='update')[1].TargetCalendarId,null)
 assert.equal(f.calls.at(-1)[0],'audit')
})

test('a retained absence with ended original enrollment can be assigned after departure',async()=>{
 const f=fixture({leftStudent:true,makeup:{...reserved,state:'pending',TargetCalendarId:null}})
 assert.equal(await f.update(),true);assert.equal(f.calls.find(c=>c[0]==='update')[1].state,'scheduled');assert.equal(f.calls.find(c=>c[0]==='attempt')[1].StudentId,3)
})

test('makeup assignment rejects overlapping orphan attendance even without a current enrollment',async()=>{
 const other={id:21,CourseId:9,TeacherId:9,status:'scheduled',version:0,startAt:new Date(Date.now()+3600000),endAt:new Date(Date.now()+7200000)}
 const f=fixture({overlaps:[other],overlapAttends:[{id:55,StudentId:3,EnrollmentId:99,status:'present'}]})
 assert.equal(await f.update(),false);assert.deepEqual(f.calls,['lock'])
})
