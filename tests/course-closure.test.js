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
function fixture({sessions=[calendar],records=[source],makeup=null,credit=null,review=null,evidence=null,drafts=[],enrollments=[{id:9,StudentId:4,status:'active',startsOn:'2020-01-01'}],billStatus='draft',actor={isActive:true,isAdmin:true,sessionVersion:3},active=true,inventory=null}={}){
  const tx={LOCK:{UPDATE:'UPDATE'}},calls=[]
  const course={id:3,isActive:active,update:async(v,o)=>{assert.equal(o.transaction,tx);calls.push(['course',v]);Object.assign(course,v)}}
  const models={CourseInventory:{findOne:async q=>{assert.equal(q.transaction,tx);assert.equal(q.lock,tx.LOCK.UPDATE);return inventory}},SessionEnrollmentGrant:{findAll:async()=>[]},Calendar:{findAll:async()=>sessions,findByPk:async()=>target},Attend:{findAll:async()=>records},Enrollment:{findAll:async()=>enrollments},MakeupLesson:{findOne:async()=>makeup,findAll:async()=>[]},MakeupAttempt:{findOne:async()=>evidence},TuitionLeaveReview:{findOne:async()=>review},TuitionBillItem:{findOne:async()=>credit,findAll:async()=>drafts.map(b=>({TuitionBill:b}))},TuitionBill:{findByPk:async()=>({status:billStatus}),findAll:async()=>[]},User:{findByPk:async()=>actor},Course:{findByPk:async()=>course},AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);calls.push(['audit',v])}},sequelize:{transaction:fn=>fn(tx),query:async()=>{calls.push(['lock']);return [[{id:1}]]}}}
  const file=require.resolve('../services/courseService');delete require.cache[file];const load=Module._load
  Module._load=function(request,parent,...rest){if(parent?.filename===file){if(request==='sequelize')return {Op};if(request==='../models')return models;if(['./referenceNumberService','./teacherService'].includes(request))return {}}return load.call(this,request,parent,...rest)}
  let service;try{service=require(file)}finally{Module._load=load;delete require.cache[file]}
  return {calls,course,remove:()=>service.deleteCourse(3),check:()=>checkClosure(models,Op,3,tx),close:extra=>service.setCourseActive(3,false,{actorId:7,actorSessionVersion:3,reason:'結束課程',...extra}),open:extra=>service.setCourseActive(3,true,{actorId:7,actorSessionVersion:3,reason:'重新開課',...extra})}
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
    const f=fixture(options);assert.equal((await f.close()).changed,true);assert.equal(f.course.isActive,false);assert.equal(f.calls.at(-1)[1].action,'close')
  }
})
test('draft warning binds the currently observed version, reopening needs current admin and reason',async()=>{
  const drafts=[{id:10,version:1}], f=fixture({makeup:{state:'closed'},drafts})
  const warn=await f.close();assert.equal(warn.code,'DRAFT_CONFIRMATION_REQUIRED');assert.equal(f.course.isActive,true)
  drafts[0].version=2;assert.equal((await f.close({draftKey:warn.key})).code,'DRAFT_CONFIRMATION_REQUIRED')
  const current=await f.check();assert.equal((await f.close({draftKey:current.key})).changed,true)
  assert.equal((await f.open({reason:''})).code,'REASON_REQUIRED');assert.equal((await f.open()).changed,true);assert.equal(f.calls.at(-1)[1].action,'reopen')
  assert.equal((await fixture({actor:{isAdmin:false,isActive:true,sessionVersion:3}}).close()).code,'FORBIDDEN')
})

test('standalone scheduled anchor session prevents closure and completed shared evidence resolves original absence',async()=>{
 const standalone={...target,sessionKind:'standalone_makeup',CourseId:3}
 assert.equal((await fixture({sessions:[calendar,{...standalone,status:'scheduled'}],makeup:lesson,evidence:attempt}).close()).code,'UNFINISHED_SESSIONS')
 assert.equal(completedMakeupEvidence(lesson,attempt,source,standalone),true)
 assert.equal((await fixture({sessions:[calendar,standalone],makeup:lesson,evidence:attempt}).close()).changed,true)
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
