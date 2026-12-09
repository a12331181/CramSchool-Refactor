const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { getSessionEnrollmentState: state, getConfirmedSessionEnrollment: confirmed, getMonthEnrollmentState: month, assertEnrollmentUtc } = require('../services/courseSessionEnrollmentRules')
const { parseTaipeiDateTime: at, getTaipeiMonthRange, getTaipeiDate } = require('../utils/date')
const day = '2026-12-01'
const time = t => at(`${day}T${t}`)
const row = (extra = {}) => ({ id: 1, startsOn: day, endsOn: null, startsAt: null, endsAt: null, status: 'active', ...extra })
test('new enrollment is eligible from exact start, not earlier that day', () => {
  const r = row({ startsAt: time('16:15') })
  assert.equal(state(r, time('16:00')), 'outside')
  assert.equal(state(r, time('16:15')), 'eligible')
  assert.equal(state(r, time('17:00')), 'eligible')
  assert.equal(state(r, day), 'review')
})
test('withdrawal retains sessions already started, excludes exact end and later; rejoin selects correct enrollment', () => {
  const old = row({ startsAt: time('09:00'), endsOn: day, endsAt: time('16:15'), status: 'ended' })
  const next = row({ id: 2, startsAt: time('16:30') })
  assert.equal(confirmed([old, next], time('16:00')).id, 1)
  assert.equal(confirmed([old, next], time('16:15')), null)
  assert.equal(confirmed([old, next], time('16:30')).id, 2)
  assert.equal(confirmed([old, next], day), null)
})
test('legacy date-only boundaries remain unchanged; no synthetic timestamp is persisted', () => {
  const r = row({ startsOn: '2026-11-30', endsOn: day, status: 'ended' })
  assert.equal(state(r, at('2026-11-30T23:59')), 'eligible')
  assert.equal(state(r, time('00:00')), 'outside')
  assert.equal(state(row(), time('00:00')), 'eligible')
  assert.equal(state(row(), day), 'eligible')
  assert.equal(state(row({ startsOn: null }), time('16:00')), 'review')
  assert.equal(confirmed([row(), row({ id: 2, startsOn: null })], time('16:00')), null)
})
test('invalid precise date, reverse interval and ambiguous overlapping records fail closed', () => {
  assert.equal(state(row({ startsAt: at('2026-11-30T15:00') }), time('16:00')), 'review')
  assert.equal(state(row({ startsAt: time('16:00'), endsAt: time('15:00'), endsOn: day, status: 'ended' }), time('16:00')), 'review')
  assert.equal(confirmed([row(), row({ id: 2 })], time('16:00')), null)
})
test('monthly membership handles exact same-day periods and Taipei month boundaries without repricing issued bills', () => {
  const range = getTaipeiMonthRange('2026-12')
  const r = row({ startsAt: time('15:00'), endsOn: day, endsAt: time('16:00'), status: 'ended' })
  assert.equal(month(r, range), 'in_month')
  assert.equal(month({ ...r, endsAt: r.startsAt }, range), 'outside_month')
  assert.equal(month(row({ startsOn: '2026-11-01', endsOn: day, status: 'ended' }), range), 'outside_month')
  assert.equal(month(row({ startsOn: '2027-01-01', startsAt: at('2027-01-01T00:00') }), range), 'outside_month')
})
test('migration is nullable, no history update; partial DDL resumes and unexpected type stops', async () => {
  const migration = require('../migrations/20261126010700-add-enrollment-effective-times')
  const calls = []
  const q = { sequelize: { options: { timezone: '+00:00' } }, describeTable: async () => ({ startsAt: { type: 'DATETIME(3)', allowNull: true } }), addColumn: async (...args) => calls.push(args) }
  await migration.up(q, { DATE: precision => `DATETIME(${precision})` })
  assert.deepEqual(calls, [['Enrollments', 'endsAt', { type: 'DATETIME(3)', allowNull: true }]])
  q.describeTable = async () => ({ startsAt: { type: 'DATE', allowNull: true } })
  await assert.rejects(migration.up(q, {}), /Unexpected/)
  await assert.rejects(migration.down(), /preserved/)
  assert.throws(() => assertEnrollmentUtc({ options: { timezone: '+08:00' } }), /UTC/)
})
function load(name, models, deps = {}) {
  const file = require.resolve('../services/' + name); delete require.cache[file]; const original = Module._load
  const Op = Object.fromEntries(['gt','gte','lt','lte','in','ne','or','and'].map(k => [k, Symbol(k)]))
  Module._load = function (request, parent, ...rest) {
    if (request === 'sequelize') return { Op }
    if (parent?.filename === file) { if (request === '../models') return { SessionEnrollmentGrant: { findAll: async () => [] }, ...models }; if (Object.hasOwn(deps, request)) return deps[request] }
    return original.call(this, request, parent, ...rest)
  }
  try { return require(file) } finally { Module._load = original; delete require.cache[file] }
}
test('selection and withdrawal persist precise instant under schedule lock and audit', async () => {
  const calls = [], tx = { LOCK: { UPDATE: 'UPDATE' } }; let membership = null, evidence = 1, admin = true, conflict = false, price = 500, scheduleVersion = 1
  const identity={actorId:9,actorSessionVersion:1}, input={studentId:1,courseId:2,enrollmentId:3}
  const service = load('enrollmentService', {
    sequelize: { options: { timezone: '+00:00' }, transaction: (...args) => args.at(-1)(tx), query: async (sql, opts) => { assert.equal(opts.transaction, tx); calls.push('lock'); return [[{ id: 1 }]] } },
    Student: { findByPk: async () => ({ id:1,status: 1,version:0 }) }, Course: { findByPk: async () => ({ id:2,isActive: true,price,type:"依堂數計費" }) },
    AuditLog: {create: async (v,o)=>{assert.equal(o.transaction,tx);calls.push(v.action)}},
    Enrollment: { findAll: async () => membership ? [membership] : [],
      create: async (v, opts) => { assert.equal(opts.transaction, tx); calls.push('create'); membership = { ...v,id:3 };return membership },
      update:async(u,o)=>{assert.equal(o.transaction,tx);assert.equal(o.where.id,3);calls.push('end');Object.assign(membership,u);return [1]} }
  }, { './studentEnrollmentConflictService': { inspectEnrollmentConflicts: async () => ({review:[],conflicts:conflict?[{calendarId:5}]:[],evidence:[scheduleVersion]}) },
    './studentWriteAccess':{lockStudentActor:async(_,t,i)=>{assert.equal(t,tx);assert.equal(i,identity);return {id:9,isActive:true,isAdmin:admin}}},
    './enrollmentWithdrawalService':{readWithdrawalImpact:async()=>({evidence:[evidence],lastCourse:true})} })
  admin=false;assert.equal((await service.addEnrollment(input,identity)).reason,'FORBIDDEN');admin=true
  conflict=true;assert.equal((await service.addEnrollment(input,identity)).reason,'STUDENT_SCHEDULE_CONFLICT');conflict=false
  assert.equal((await service.addEnrollment(input,identity)).reason,'STALE_PREVIEW')
  let addPreview=await service.getAddEnrollmentPreview(1,2,identity)
  assert.equal(addPreview.ok,true); assert.ok(addPreview.preview.token)
  price=600
  let rejected=await service.addEnrollment({...input,confirmation:addPreview.preview.token},identity)
  assert.equal(rejected.reason,'STALE_PREVIEW'); assert.equal(rejected.preview.course.price,600)
  scheduleVersion++
  rejected=await service.addEnrollment({...input,confirmation:rejected.preview.token},identity)
  assert.equal(rejected.reason,'STALE_PREVIEW');assert.equal(membership,null)
  assert.equal((await service.addEnrollment({...input,confirmation:rejected.preview.token},identity)).created, true)
  assert.ok(membership.startsAt instanceof Date); assert.equal(membership.startsOn, getTaipeiDate(membership.startsAt))
  assert.equal((await service.removeEnrollment(input,identity)).reason,'CONFIRMATION_REQUIRED')
  const preview=await service.getWithdrawalPreview(input,identity)
  evidence++
  const form={...input,confirmed:'1',reason:'退選測試',confirmation:preview.preview.token}
  const stale=await service.removeEnrollment(form,identity);assert.equal(stale.reason,'STALE_PREVIEW');assert.equal(membership.status,'active')
  assert.equal((await service.removeEnrollment({...form,confirmation:stale.preview.token},identity)).removed,true)
  assert.ok(membership.endsAt >= membership.startsAt); assert.equal(membership.endsOn, getTaipeiDate(membership.endsAt))
  assert.deepEqual(calls.filter(c=>c!=='lock'), ['create','enrollment_add','end','enrollment_end'])
})
test('tuition session preview uses exact eligibility, not the date alone', async () => {
  const { getTuitionPreview } = load('tuitionPricingService', {
    sequelize: { options: { timezone: '+00:00' } },
    Enrollment: { findAll: async () => [row({ startsAt: time('16:15') })] },
    Course: { findByPk: async () => ({ id: 1, type: '依堂數計費', price: 500 }) }, Attend: { findAll: async () => [] },
    Calendar: { findAll: async () => [15,17].map(hour => ({ id: hour, startAt: time(`${hour}:00`), endAt: time(`${hour}:59`), status: 'scheduled' })), count: async () => 0 }
  })
  const result = await getTuitionPreview({ courseId: 1, studentId: 2, billingMonth: '2026-12' })
  assert.equal(result.ok, true); assert.deepEqual(result.calendars.map(c => c.id), [17]); assert.equal(result.billableCount, 1); assert.equal(result.baseAmount, 500)
})
test('attendance roster uses exact start to exclude late joiners and retain students withdrawn during class', async () => {
  const session = { id: 5, CourseId: 1, TeacherId: 8, startAt: time('16:00'), endAt: time('17:00'), status: 'scheduled', Teacher: { UserId: 9 }, Course: { id: 1, isActive: true } }
  const membership = [row({ StudentId: 1, startsAt: time('15:00'), status: 'ended', endsOn: day, endsAt: time('16:15') }), row({ StudentId: 2, startsAt: time('16:15') }), row({ StudentId: 3, startsOn: null })]
  const { getAttendanceRoster } = load('attendanceService', {
    User: { findByPk: async () => ({ id: 9, isAdmin: true, isActive: true }) },
    Calendar: { findOne: async () => session }, Course: {}, Teacher: {},
    Enrollment: { findAll: async () => membership },
    Student: { findAll: async q => { const ids = q.where.id[Object.getOwnPropertySymbols(q.where.id)[0]]; assert.deepEqual(ids, [1, 3]); return ids.map(id => ({ id })) } },
    MakeupLesson: { findAll: async () => [] },
    Attend: { findAll: async () => [{ id: 11, StudentId: 1, EnrollmentId: 1, status: 'present' }] }
  }, { './teacherService': {} })
  const result = await getAttendanceRoster({ courseId: 1, calendarId: 5, userId: 9 })
  assert.equal(result.pendingCount, 1); assert.deepEqual(result.students.map(r => [r.id, r.hasAttend, r.needsEnrollmentReview]), [[1,true,false],[3,false,true]])
})
test('student timetable same-day eligibility uses startAt, legacy date-only sessions do not guess precise boundary', async () => {
  const session = (id, startAt, endAt) => ({ id, CourseId: 1, startAt, endAt, status: 'scheduled', Course: { name: 'A' } })
  const { getSchedule } = load('timetableService', {
    Calendar: { findAll: async q => q.where.date ? [{ id: 3, CourseId: 1, date: day, startAt: null, endAt: null }] : [session(1,time('15:00'),time('16:00')),session(2,time('17:00'),time('18:00'))] },
    Course: {}, Classroom: {}, Teacher: {}, Student: {}, Attend: {}, Enrollment: { findAll: async () => [row({ CourseId: 1, startsAt: time('16:15') })] }
  }, { './makeupService': { getStudentMakeupIds: async () => new Set() } })
  const result = await getSchedule({ day, mode: 'day', studentId: 1 })
  assert.deepEqual(result.sessions.map(r => r.id), [2]); assert.deepEqual(result.legacy, [])
})

test('standalone makeup is never billed even for anchor-course enrolled student; monthly policy stays unchanged',async()=>{
 const queried=[];let type='依堂數計費';const service=load('tuitionPricingService',{
 sequelize:{options:{timezone:'+00:00'}},Enrollment:{findAll:async()=>[row()]},Course:{findByPk:async()=>({id:1,type,price:500})},Attend:{findAll:async()=>[]},Calendar:{findAll:async q=>{queried.push(q.where.sessionKind);return[{id:1,sessionKind:'regular',startAt:time('15:00'),endAt:time('16:00'),status:'scheduled'},{id:2,sessionKind:'standalone_makeup',startAt:time('16:00'),endAt:time('17:00'),status:'scheduled'}]},count:async q=>{queried.push(q.where.sessionKind);return 0}}
 });const params={courseId:1,studentId:2,billingMonth:'2026-12'};const per=await service.getTuitionPreview(params);assert.equal(per.baseAmount,500);assert.deepEqual(per.calendars.map(c=>c.id),[1]);type='依月計費';const monthly=await service.getTuitionPreview(params);assert.equal(monthly.baseAmount,500);assert.deepEqual(monthly.calendars.map(c=>c.id),[1]);assert.deepEqual(queried,['regular','regular','regular','regular'])
})
test('standalone timetable is visible only to assigned student and marked as free makeup',async()=>{
 let assigned=new Set();const session={id:2,CourseId:1,sessionKind:'standalone_makeup',startAt:time('17:00'),endAt:time('18:00'),status:'scheduled',Course:{name:'A'}}
 const {getSchedule}=load('timetableService',{Calendar:{findAll:async q=>q.where.date?[]:[session]},Course:{},Classroom:{},Teacher:{},Student:{},Attend:{},Enrollment:{findAll:async()=>[row({CourseId:1})]}},{'./makeupService':{getStudentMakeupIds:async()=>assigned}})
 const query={day,mode:'day',studentId:1,metadataOnly:true};assert.deepEqual((await getSchedule(query)).sessions,[]);assigned=new Set([2]);const {sessions}=await getSchedule(query);assert.equal(sessions.length,1);assert.match(sessions[0].courseName,/獨立免費補課/);assert.equal(sessions[0].canMove,false)
})
test('standalone attendance roster never reads anchor enrollment',async()=>{
 const session={id:5,CourseId:1,TeacherId:8,sessionKind:'standalone_makeup',startAt:time('16:00'),endAt:time('17:00'),status:'scheduled',Teacher:{UserId:9},Course:{id:1,isActive:true}}
 const {getAttendanceRoster}=load('attendanceService',{User:{findByPk:async()=>({id:9,isAdmin:true,isActive:true})},Calendar:{findOne:async()=>session},Course:{},Teacher:{},Enrollment:{findAll:async()=>{throw Error('anchor enrollment must not be loaded')}},Student:{findAll:async()=>[{id:2}]},MakeupLesson:{findAll:async()=>[{id:3,AttendId:4,state:'scheduled',version:1,Attend:{StudentId:2,status:'excused'}}]},MakeupAttempt:{findAll:async()=>[]},Attend:{findAll:async()=>[]}},{'./teacherService':{}})
 const result=await getAttendanceRoster({courseId:1,calendarId:5,userId:9});assert.equal(result.standaloneMakeup,true);assert.deepEqual(result.students,[]);assert.equal(result.makeups[0].id,2)
})

test('single-session grant is shared by pricing, formal roster and student timetable without altering enrollment time', async () => {
  const enrollment = row({StudentId:2, CourseId:1, startsAt:time('16:15')})
  const first = {id:5,CourseId:1,TeacherId:8,version:0,startAt:time('16:00'),endAt:time('17:00'),status:'scheduled',sessionKind:'regular',Teacher:{UserId:9},Course:{id:1,name:'A',isActive:true}}
  const second = {...first,id:6,startAt:time('17:00'),endAt:time('18:00')}
  const grant = {id:7,CalendarId:5,CourseId:1,StudentId:2,EnrollmentId:1,calendarVersion:0,startAt:first.startAt,endAt:first.endAt,Enrollment:enrollment}
  const common = {Enrollment:{findAll:async()=>[enrollment]},SessionEnrollmentGrant:{findAll:async()=>[grant]},Attend:{findAll:async()=>[]}}
  const pricing = load('tuitionPricingService',{...common,sequelize:{options:{timezone:'+00:00'}},Course:{findByPk:async()=>({id:1,type:'依堂數計費',price:500})},Calendar:{findAll:async()=>[first,second],count:async()=>0}})
  const preview = await pricing.getTuitionPreview({courseId:1,studentId:2,billingMonth:'2026-12'})
  assert.equal(preview.ok,true); assert.equal(preview.baseAmount,1000); assert.deepEqual(preview.calendars.map(c=>[c.id,c.sessionGrantId]),[[5,7],[6,undefined]])
  const attendance = load('attendanceService',{...common,User:{findByPk:async()=>({id:9,isAdmin:true,isActive:true})},Calendar:{findOne:async()=>first},Course:{},Teacher:{},Student:{findAll:async()=>[{id:2}]},MakeupLesson:{findAll:async()=>[]}}, {'./teacherService':{}})
  const roster = await attendance.getAttendanceRoster({courseId:1,calendarId:5,userId:9})
  assert.equal(roster.students[0].id,2); assert.equal(roster.students[0].sessionGrantId,7); assert.equal(roster.students[0].needsEnrollmentReview,false)
  const timetable = load('timetableService',{...common,Calendar:{findAll:async q=>q.where.date?[]:[first,second]},Course:{},Classroom:{},Teacher:{},Student:{}},{'./makeupService':{getStudentMakeupIds:async()=>new Set()}})
  assert.deepEqual((await timetable.getSchedule({day,mode:'day',studentId:2})).sessions.map(c=>c.id),[5,6])
  assert.equal(enrollment.startsAt.getTime(),time('16:15').getTime()); assert.equal(enrollment.sessionGrantId,undefined)
  const {mergeSessionGrants}=require('../services/sessionEnrollmentGrantRules')
  const {rosterKey}=require('../services/rosterVersion')
  const merged=mergeSessionGrants([enrollment],[grant],first)
  assert.notEqual(rosterKey(first,2,merged,[]),rosterKey(first,2,[enrollment],[]))
  assert.equal(state(mergeSessionGrants([enrollment],[grant],{...first,version:1})[0],first.startAt),'review')
  assert.equal(state(mergeSessionGrants([enrollment],[grant],{...first,sessionKind:'standalone_makeup'})[0],first.startAt),'outside')
})

test('admin grant requires real enrollment, atomic audit and no issued bill or unresolved completed attendance', async () => {
  const date='2026-11-20', start=at(date+'T16:00'), end=at(date+'T17:00')
  const session={id:5,CourseId:1,TeacherId:8,version:0,startAt:start,endAt:end,status:'scheduled',sessionKind:'regular'}
  const enrollment=row({StudentId:2,CourseId:1,startsOn:date,startsAt:at(date+'T16:15')})
  const tx={LOCK:{UPDATE:'UPDATE'}}, calls=[];let issued=false, existing=null, active=true, authorized=true, other=[]
  const service=load('sessionEnrollmentGrantService',{
    sequelize:{options:{timezone:'+00:00'},transaction:fn=>fn(tx),query:async(sql,options)=>{assert.equal(options.transaction,tx);calls.push('lock');return [[{id:1}]]}},
    User:{findByPk:async()=>({id:9,isActive:true,isAdmin:authorized,sessionVersion:1})}, Student:{findByPk:async()=>({id:2,status:1})}, Course:{findByPk:async()=>({id:1,isActive:active})},
    Calendar:{findByPk:async()=>session,findAll:async()=>other}, Enrollment:{findByPk:async()=>enrollment,findAll:async()=>[enrollment]},
    SessionEnrollmentGrant:{findAll:async()=>[],findOne:async()=>existing,create:async(data,options)=>{assert.equal(options.transaction,tx);calls.push('grant');existing={...data,id:7};return existing}},
    Attend:{findOne:async()=>null},MakeupLesson:{findAll:async()=>[]},MakeupAttempt:{findOne:async()=>null},TuitionBill:{findOne:async()=>issued?{id:8}:null},
    AuditLog:{create:async(data,options)=>{assert.equal(options.transaction,tx);assert.equal(data.entityId,7);assert.equal(data.reason,'確認本堂實際參與');calls.push('audit')}}
  })
  const params={courseId:1,calendarId:5,studentId:2,enrollmentId:1,actorId:9,actorSessionVersion:1,calendarVersion:0,calendarStartAt:start.toISOString(),calendarEndAt:end.toISOString(),reason:'確認本堂實際參與'}
  issued=true;assert.equal((await service.grantSessionEligibility(params)).code,'BILL_ALREADY_ISSUED');issued=false
  session.status='completed';assert.equal((await service.grantSessionEligibility(params)).code,'SOURCE_REQUIRES_REVIEW');session.status='scheduled'
  active=false;assert.equal((await service.grantSessionEligibility(params)).code,'SESSION_UNAVAILABLE');active=true
  authorized=false;assert.equal((await service.grantSessionEligibility(params)).code,'FORBIDDEN');authorized=true
  other=[{...session,id:6,startAt:at(date+'T16:30'),endAt:at(date+'T17:30')}];assert.equal((await service.grantSessionEligibility(params)).code,'STUDENT_CONFLICT');other=[]
  assert.deepEqual(await service.grantSessionEligibility(params),{ok:true,grantId:7})
  assert.deepEqual(calls.slice(-3),['lock','grant','audit']);assert.equal(existing.EnrollmentId,1);assert.equal(enrollment.startsAt.getTime(),at(date+'T16:15').getTime())
  assert.equal((await service.grantSessionEligibility(params)).code,'GRANT_EXISTS')
})

test('enrollment directory presents teacher and configured time without guessing actual sessions',async()=>{
 const service=load('enrollmentService',{
  Student:{findByPk:async()=>({id:1,status:1,name:'測試'})},Enrollment:{findAll:async()=>[]},Teacher:{},
  Course:{findAll:async q=>{assert.ok(q.attributes.includes('time'));assert.ok(q.attributes.includes('TeacherId'));assert.equal(q.include[0].required,false);return [{id:3,isActive:true,name:'數學',time:'週一 16:00',Teacher:{name:'老師甲'}},{id:4,isActive:true,name:'珠心算'}]}}
 },{'./studentEnrollmentConflictService':{},'./enrollmentWithdrawalService':{}})
 const result=await service.getEnrollmentPage(1);assert.equal(result.courses[0].teacherName,'老師甲');assert.equal(result.courses[0].time,'週一 16:00');assert.equal(result.courses[1].teacherName,'待核對')
})

// All-or-nothing batch reuses the single enrollment preview and write path.
function batchFixture(){
 const writes=[],tx={LOCK:{UPDATE:'UPDATE'}},identity={actorId:9,actorSessionVersion:1}
 let admin=true,price=500,blocked=null,missingHistory=null,failAudit=false
 const history=id=>[{id:100+id,StudentId:id,CourseId:7,status:'ended',startsOn:'2020-01-01',endsOn:'2020-02-01'}]
 const service=load('enrollmentService',{
  sequelize:{options:{timezone:'+00:00'},query:async(sql,o)=>{assert.equal(o.transaction,tx);return [[{id:1}]]},transaction:async(opts,fn)=>{const saved=writes.length;try{return await fn(tx)}catch(e){writes.splice(saved);throw e}}},
  Student:{findByPk:async(id,o)=>{assert.equal(o.transaction,tx);return {id,status:1,version:0,name:`學生${id}`,studentNo:`S${id}`}}},
  Course:{findByPk:async(id,o)=>{assert.equal(o.transaction,tx);return {id,isActive:true,price,type:'依堂數計費'}}},
  Enrollment:{findAll:async q=>{assert.equal(q.transaction,tx);return q.where.StudentId===missingHistory?[]:history(q.where.StudentId)},create:async(v,o)=>{assert.equal(o.transaction,tx);writes.push(['create',v]);return {id:200+v.StudentId}}},
  AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);if(failAudit&&v.entityId===2)throw new Error('audit failed');writes.push(['audit',v])}}
 },{'./studentEnrollmentConflictService':{inspectEnrollmentConflicts:async id=>({review:[],conflicts:id===blocked?[{course:'衝堂課程'}]:[],evidence:['stable',id],scheduledCount:0})},'./studentWriteAccess':{lockStudentActor:async(_,t,i)=>{assert.equal(t,tx);assert.equal(i,identity);return {id:9,isActive:true,isAdmin:admin}}},'./enrollmentWithdrawalService':{}})
 return {writes,run:(ids,confirmation,write=false)=>service.runBatchReenrollment({studentIds:ids,courseId:7,confirmation},identity,write),price:v=>price=v,block:v=>blocked=v,missing:v=>missingHistory=v,admin:v=>admin=v,fail:()=>failAudit=true}
}
test('batch reenrollment rejects invalid selection, nonadmin, missing history and conflicts without partial writes',async()=>{
 const f=batchFixture()
 for(const ids of [[],[1,1],Array.from({length:21},(_,i)=>i+1),[0]])assert.equal((await f.run(ids)).code,'INVALID_SELECTION')
 f.admin(false);assert.equal((await f.run([1,2])).code,'FORBIDDEN');f.admin(true)
 f.missing(2);let p=await f.run([1,2]);assert.equal(p.preview.allowed,false);assert.equal(p.preview.rows[1].reason,'HISTORY_REQUIRED');assert.equal((await f.run([1,2],null,true)).code,'BATCH_BLOCKED')
 f.missing(null);f.block(2);p=await f.run([1,2]);assert.equal(p.preview.rows[1].conflicts.length,1);assert.equal(p.preview.token,null);assert.equal((await f.run([1,2],null,true)).code,'BATCH_BLOCKED');assert.deepEqual(f.writes,[])
})
test('batch reenrollment binds the entire selection and price to confirmation, creates fresh periods atomically',async()=>{
 const f=batchFixture();let p=await f.run([2,1]);assert.equal(p.preview.allowed,true);assert.deepEqual(p.preview.rows.map(r=>r.studentId),[1,2]);assert.equal(f.writes.length,0)
 assert.equal((await f.run([1],p.preview.token,true)).code,'STALE_PREVIEW')
 f.price(600);let stale=await f.run([1,2],p.preview.token,true);assert.equal(stale.code,'STALE_PREVIEW');assert.equal(stale.preview.course.price,600);assert.equal(f.writes.length,0)
 f.block(2);assert.equal((await f.run([1,2],stale.preview.token,true)).code,'BATCH_BLOCKED');assert.equal(f.writes.length,0);f.block(null)
 p=await f.run([1,2]);assert.deepEqual(await f.run([2,1],p.preview.token,true),{ok:true,created:2});assert.deepEqual(f.writes.map(([k,v])=>[k,v.StudentId??v.entityId]),[['create',1],['audit',1],['create',2],['audit',2]])
 assert.equal(f.writes[0][1].startsAt.getTime(),f.writes[2][1].startsAt.getTime());assert.equal(f.writes[0][1].endsAt,null)
})
test('batch reenrollment throws inside the same transaction on audit failure (mock rollback)',async()=>{
 const f=batchFixture();const p=await f.run([1,2]);f.fail();await assert.rejects(f.run([1,2],p.preview.token,true),/audit failed/);assert.deepEqual(f.writes,[])
})
