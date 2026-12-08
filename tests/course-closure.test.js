const test=require('node:test')
const assert=require('node:assert/strict')
const Module=require('node:module')
const {sessionBlocksClosure,completedMakeupEvidence,checkClosure}=require('../services/courseClosureRules')
const {attemptData}=require('../services/makeupAttemptRules')
const startAt=new Date('2026-11-20T08:00:00Z'),endAt=new Date('2026-11-20T09:00:00Z')
const calendar={id:1,CourseId:3,status:'completed',TeacherId:2,startAt,endAt,version:0}
const target={...calendar,id:2,CourseId:4}
const source={id:3,CalendarId:1,StudentId:4,status:'excused',EnrollmentId:9,version:2}
const lesson={id:5,AttendId:3,TargetCalendarId:2,state:'completed',version:4}
const attempt={...attemptData({...lesson,version:3},source,target,'assignment'),state:'completed',activeMarker:1,attendanceStatus:'present',recordedBy:7,recordedAt:endAt}
const Op=Object.fromEntries(['in','and','or','lte','gte','ne'].map(k=>[k,Symbol(k)]))
function fixture({sessions=[calendar],records=[source],makeup=null,credit=null,review=null,evidence=null,drafts=[],enrollments=[{id:9,StudentId:4,CourseId:3,status:'active',startsOn:'2020-01-01'}],billStatus='draft',actor={isActive:true,isAdmin:true,sessionVersion:3},active=true,inventory=null,studentStatus=1}={}){
  const tx={LOCK:{UPDATE:'UPDATE'}},calls=[]
  const course={id:3,isActive:active,update:async(v,o)=>{assert.equal(o.transaction,tx);calls.push(['course',v]);Object.assign(course,v)}}
  const models={CourseInventory:{findOne:async q=>{assert.equal(q.transaction,tx);assert.equal(q.lock,tx.LOCK.UPDATE);return inventory}},SessionEnrollmentGrant:{findAll:async()=>[]},Calendar:{findAll:async()=>sessions,findByPk:async()=>target},Attend:{findAll:async()=>records},Enrollment:{findAll:async()=>enrollments.map(r=>({...r})),update:async(v,o)=>{assert.equal(o.transaction,tx);assert.equal(o.where.status,'active');const row=enrollments.find(r=>r.id===o.where.id&&r.CourseId===o.where.CourseId&&r.StudentId===o.where.StudentId&&r.status==='active');if(!row)return[0];calls.push(['enrollment',v]);Object.assign(row,v);return[1]}},Student:{findAll:async q=>{assert.equal(q.transaction,tx);return q.where.id.map(id=>({id,status:studentStatus,name:'測試學生',studentNo:'S0000000001'}))}},MakeupLesson:{findOne:async()=>makeup,findAll:async()=>[]},MakeupAttempt:{findOne:async()=>evidence},TuitionLeaveReview:{findOne:async()=>review},TuitionBillItem:{findOne:async()=>credit,findAll:async()=>drafts.map(b=>({TuitionBill:b}))},TuitionBill:{findByPk:async()=>({status:billStatus}),findAll:async()=>[]},User:{findByPk:async()=>actor},Course:{findByPk:async()=>course},AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);calls.push(['audit',v])}},sequelize:{options:{timezone:'+00:00'},transaction:fn=>fn(tx),query:async()=>{calls.push(['lock']);return [[{id:1}]]}}}
  const file=require.resolve('../services/courseService');delete require.cache[file];const load=Module._load
  Module._load=function(request,parent,...rest){if(parent?.filename===file){if(request==='sequelize')return {Op};if(request==='../models')return models;if(['./referenceNumberService','./teacherService'].includes(request))return {}}return load.call(this,request,parent,...rest)}
  let service;try{service=require(file)}finally{Module._load=load;delete require.cache[file]}
  return {calls,course,enrollments,candidates:extra=>service.getCourseReenrollmentCandidates(3,{actorId:7,actorSessionVersion:3,...extra}),remove:()=>service.deleteCourse(3),check:()=>checkClosure(models,Op,3,tx),close:extra=>service.setCourseActive(3,false,{actorId:7,actorSessionVersion:3,reason:'結束課程',...extra}),open:extra=>service.setCourseActive(3,true,{actorId:7,actorSessionVersion:3,reason:'重新開課',...extra})}
}
test('only completely legacy or valid terminal sessions permit closure',()=>{
  assert.equal(sessionBlocksClosure({status:null,startAt:null,endAt:null,TeacherId:null}),false)
  assert.equal(sessionBlocksClosure(calendar),false);assert.equal(sessionBlocksClosure({...calendar,status:'cancelled'}),false)
  for(const row of [{...calendar,status:'scheduled'},{...calendar,endAt:null},{...calendar,status:null}])assert.equal(sessionBlocksClosure(row),true)
})
test('completed makeup requires versioned actual presence and completed target',()=>{
  assert.equal(completedMakeupEvidence(lesson,attempt,source,target),true)
  for(const row of [null,{...attempt,attendanceStatus:'absent'},{...attempt,attendVersion:1},{...attempt,assignmentVersion:2}])assert.equal(completedMakeupEvidence(lesson,row,source,target),false)
  assert.equal(completedMakeupEvidence(lesson,attempt,source,{...target,status:'scheduled'}),false)
})
test('closure blocks unfinished sessions, missing decisions, ambiguous legacy makeup and conflicting compensation',async()=>{
  for(const options of [{sessions:[{...calendar,status:'scheduled'}]},{},{makeup:lesson},{makeup:{...lesson,state:'pending'}},{makeup:lesson,evidence:attempt,review:{decision:'approved',attendVersion:2}},{sessions:[{...calendar,status:'cancelled'}],makeup:{...lesson,state:'pending'}}]){
    const f=fixture(options);assert.equal((await f.close()).ok,false);assert.deepEqual(f.calls,[['lock']]);assert.equal(f.course.isActive,true)
  }
})
test('legal no-makeup decision, approved deferred credit or verified completed makeup allow closing without altering attendance',async()=>{
  for(const options of [{makeup:{state:'closed'}},{review:{decision:'approved',attendVersion:2}},{makeup:lesson,evidence:attempt}]){
    const f=fixture(options);const preview=await f.close();assert.equal(preview.code,'CLOSE_CONFIRMATION_REQUIRED');assert.equal((await f.close({draftKey:preview.key})).changed,true);assert.equal(f.course.isActive,false);assert.equal(f.calls.at(-1)[1].action,'close')
  }
})
test('draft warning binds the currently observed version, reopening needs current admin and reason',async()=>{
  const drafts=[{id:10,version:1}], f=fixture({makeup:{state:'closed'},drafts})
  const warn=await f.close();assert.equal(warn.code,'CLOSE_CONFIRMATION_REQUIRED');assert.equal(f.course.isActive,true)
  drafts[0].version=2;assert.equal((await f.close({draftKey:warn.key})).code,'CLOSE_CONFIRMATION_REQUIRED')
  const current=await f.close();assert.equal((await f.close({draftKey:current.key})).changed,true)
  assert.equal((await f.open({reason:''})).code,'REASON_REQUIRED');assert.equal((await f.open()).changed,true);assert.equal(f.calls.at(-1)[1].action,'reopen')
  assert.equal((await fixture({actor:{isAdmin:false,isActive:true,sessionVersion:3}}).close()).code,'FORBIDDEN')
})

test('standalone scheduled anchor session prevents closure and completed shared evidence resolves original absence',async()=>{
 const standalone={...target,sessionKind:'standalone_makeup',CourseId:3}
 assert.equal((await fixture({sessions:[calendar,{...standalone,status:'scheduled'}],makeup:lesson,evidence:attempt}).close()).code,'UNFINISHED_SESSIONS')
 assert.equal(completedMakeupEvidence(lesson,attempt,source,standalone),true)
 const f=fixture({sessions:[calendar,standalone],makeup:lesson,evidence:attempt});const preview=await f.close();assert.equal((await f.close({draftKey:preview.key})).changed,true)
})

test('closure revalidates completed regular roster, including missing or contradictory attendance',async()=>{
 for (const options of [{records:[]},{records:[{...source,EnrollmentId:99}]},{records:[{...source,status:'unmarked'}]},{enrollments:[]}]) {
   const f=fixture({...options,makeup:{state:'closed'}})
   assert.equal((await f.close()).code,'ATTEND_REQUIRES_REVIEW')
   assert.deepEqual(f.calls,[['lock']])
 }
})

test('course closure rejects nonzero inventory before changing course or billing',async()=>{
 const f=fixture({inventory:{id:1,quantity:4},makeup:{state:'closed'}})
 assert.equal((await f.close()).code,'INVENTORY_NONZERO');assert.equal(f.course.isActive,true);assert.deepEqual(f.calls,[['lock']])
})

test('course deletion refuses any remaining inventory master, including zero stock',async()=>{
 const f=fixture({inventory:{id:1,quantity:0}});assert.equal((await f.remove()).code,'COURSE_HAS_INVENTORY');assert.deepEqual(f.calls,[['lock']])
})


test('course closure requires confirmed enrollment impact, ends current intervals and never revives them on reopen',async()=>{
 const f=fixture({makeup:{state:'closed'}})
 const preview=await f.close();assert.equal(preview.code,'CLOSE_CONFIRMATION_REQUIRED');assert.equal(preview.enrollments.length,1);assert.equal(f.course.isActive,true);assert.equal(f.enrollments[0].status,'active')
 const result=await f.close({draftKey:preview.key});assert.equal(result.changed,true);assert.equal(f.course.isActive,false);assert.equal(f.enrollments[0].status,'ended');assert.ok(f.enrollments[0].endsAt instanceof Date);assert.equal(f.enrollments[0].endsOn,require('../utils/date').getTaipeiDate(f.enrollments[0].endsAt));assert.equal(f.enrollments[0].startsOn,'2020-01-01')
 assert.ok(f.calls.some(([kind,v])=>kind==='audit'&&v.entityType==='Student'&&v.action==='enrollment_end'&&v.entityId===4))
 assert.equal((await f.open()).changed,true);assert.equal(f.enrollments[0].status,'ended')
})
test('reopening legacy closed courses with active enrollments must not reactivate historical relationships',async()=>{
 const f=fixture({active:false,makeup:{state:'closed'}})
 assert.equal((await f.open()).code,'ENROLLMENT_REQUIRES_REVIEW');assert.equal(f.course.isActive,false);assert.equal(f.enrollments[0].status,'active');assert.deepEqual(f.calls,[['lock']])
})


test('closure rejects future, duplicate, malformed or left-student active intervals without writing history',async()=>{
 const base={id:9,StudentId:4,CourseId:3,status:'active',startsOn:'2020-01-01'}
 for(const options of [{enrollments:[{...base,startsOn:'2099-01-01'}]},{enrollments:[base,{...base,id:10}]},{enrollments:[{...base,startsOn:null}]},{studentStatus:2}]){
  const f=fixture({...options,sessions:[],records:[]});assert.equal((await f.close()).code,'ENROLLMENT_REQUIRES_REVIEW');assert.deepEqual(f.calls,[['lock']]);assert.equal(f.course.isActive,true)
 }
})
test('closure confirmation cannot be reused after the roster changes, even with no drafts',async()=>{
 const f=fixture({sessions:[],records:[]});const preview=await f.close();f.enrollments.push({id:10,StudentId:5,CourseId:3,status:'active',startsOn:'2020-01-01'})
 const stale=await f.close({draftKey:preview.key});assert.equal(stale.code,'CLOSE_CONFIRMATION_REQUIRED');assert.equal(stale.enrollments.length,2);assert.equal(f.course.isActive,true);assert.ok(f.enrollments.every(r=>r.status==='active'))
 assert.equal((await f.close({draftKey:stale.key})).changed,true);assert.ok(f.enrollments.every(r=>r.status==='ended'))
})


test('historical student chooser includes only valid ended history and never writes an enrollment',async()=>{
 const ended={id:9,StudentId:4,CourseId:3,status:'ended',startsOn:'2020-01-01',endsOn:'2020-02-01'}
 const f=fixture({enrollments:[ended,{...ended,id:10,startsOn:'2020-03-01',endsOn:'2020-04-01'},{...ended,id:11,StudentId:5,endsOn:null},{...ended,id:12,StudentId:6,status:'active',endsOn:null}]})
 const result=await f.candidates();assert.equal(result.ok,true);assert.deepEqual(result.rows.map(r=>[r.id,r.allowed,r.label]),[[4,true,'可重新選課'],[5,false,'修課資料待核對']]);assert.deepEqual(f.calls,[])
 const left=await fixture({enrollments:[ended],studentStatus:2}).candidates();assert.equal(left.rows[0].allowed,false);assert.equal(left.rows[0].label,'學生已離校')
 const current=await fixture({enrollments:[ended,{...ended,id:13,status:'active',startsOn:'2020-03-01',endsOn:null}]}).candidates();assert.equal(current.rows[0].label,'目前已修課');assert.equal(current.rows[0].allowed,false)
 assert.equal((await fixture({active:false,enrollments:[ended]}).candidates()).code,'COURSE_CLOSED')
 assert.equal((await fixture({enrollments:[ended]}).candidates({actorSessionVersion:4})).code,'FORBIDDEN')
 const overlapping=await fixture({enrollments:[ended,{...ended,id:14,startsOn:'2020-01-15',endsOn:'2020-03-01'}]}).candidates();assert.equal(overlapping.rows[0].label,'修課資料待核對');assert.equal(overlapping.rows[0].allowed,false)
})
