const test=require('node:test')
const assert=require('node:assert/strict')
const Module=require('node:module')
const {validEvidence,attemptData,outcome}=require('../services/makeupAttemptRules')
function load(name,models,deps={}){
  const file=require.resolve('../services/'+name);delete require.cache[file];const original=Module._load
  const Op=Object.fromEntries(['gt','gte','lt','lte','in','ne','or','and'].map(k=>[k,Symbol(k)]))
  Module._load=function(request,parent,...rest){if(parent?.filename===file){if(request==='sequelize')return {Op,col:x=>x,fn:()=>({}),where:()=>({}),literal:x=>x};if(request==='../models')return {SessionEnrollmentGrant:{findAll:async()=>[]},...models};if(Object.hasOwn(deps,request))return deps[request]}return original.call(this,request,parent,...rest)}
  try{return require(file)}finally{Module._load=original;delete require.cache[file]}
}
function fixture({status=null,secondStatus,nowPhase='late',teacherId=7,admin=true,credit=false,sourceReserved=false,stale=false,legacy=false,standalone=false,empty=false,formalTarget=false,leftStudent=false}={}){
  const now=new Date(), offset=m=>new Date(now.getTime()+m*60000), calls=[], tx={LOCK:{UPDATE:'UPDATE'}}
  const target={id:10,CourseId:3,TeacherId:7,version:0,status:'scheduled',startAt:offset(nowPhase==='late'?-110:-15),endAt:offset(nowPhase==='late'?-50:45)}
  if(standalone)target.sessionKind='standalone_makeup'
  const original={id:11,CourseId:4,TeacherId:7,version:0,status:'completed',startAt:offset(-1440),endAt:offset(-1380)}
  const originals=[],lessons=[],attempts=[]
  function writable(row,label){return Object.assign(row,{update:async(v,o)=>{assert.equal(o.transaction,tx);calls.push([label,v]);Object.assign(row,v);return row}})}
  writable(target,'calendar')
  for(const [i,mark] of (empty?[]:[status,...(secondStatus!==undefined?[secondStatus]:[])]).entries()){
    const source={id:20+i,CalendarId:11,StudentId:30+i,EnrollmentId:40+i,version:2,status:'excused'}
    const lesson=writable({id:50+i,AttendId:source.id,TargetCalendarId:10,version:3,state:'scheduled'},'lesson')
    const attempt=writable({...attemptData(lesson,source,target,'assignment'),id:60+i,attendanceStatus:mark,attendanceReason:mark==='excused'?'再次請假':'',recordedAt:mark?offset(-20):null,recordedBy:mark?1:null},'attempt')
    if(stale)attempt.attendVersion=1
    originals.push(source);lessons.push(lesson);if(!legacy)attempts.push(attempt)
  }
  const models={Diary:{count:async()=>0},sequelize:{transaction:fn=>fn(tx),query:async(sql,o)=>{assert.match(sql,/ScheduleWrites/);assert.equal(o.transaction,tx);calls.push(['lock']);return [[{id:1}]]}},
    Student:{findByPk:async()=>({id:30,status:leftStudent?2:1})},User:{findByPk:async()=>({id:1,isActive:true,isAdmin:admin,sessionVersion:3})},Teacher:{findAll:async()=>[{id:teacherId}]},Course:{findByPk:async()=>({isActive:true})},Calendar:{findOne:async()=>target,findByPk:async id=>id===10?target:original},
    Enrollment:{findAll:async q=>{if(standalone&&q.where.CourseId===3)throw Error('must not read anchor enrollment');return q.where.CourseId===4?originals.filter(a=>!q.where.StudentId||a.StudentId===q.where.StudentId).map(a=>({id:a.EnrollmentId,StudentId:a.StudentId,startsOn:'2000-01-01',status:leftStudent?'ended':'active',endsOn:leftStudent?require('../utils/date').getTaipeiDate(now):null,endsAt:leftStudent?now:null})):[]}},
    Attend:{findAll:async()=>sourceReserved?originals:formalTarget?[{StudentId:99,EnrollmentId:42,status:'present'}]:[],findByPk:async id=>originals.find(a=>a.id===id)},MakeupLesson:{findByPk:async id=>lessons.find(l=>l.id===id),findAll:async()=>lessons.filter(l=>l.TargetCalendarId===10&&['scheduled','completed'].includes(l.state)).map(l=>({...l,Attend:originals.find(a=>a.id===l.AttendId)})),findOne:async()=>sourceReserved?lessons[0]:null},
    MakeupAttempt:{findByPk:async id=>attempts.find(a=>a.id===id),findAll:async q=>attempts.filter(a=>a.CalendarId===q.where.CalendarId&&a.StudentId===q.where.StudentId&&a.id!==q.where.id[Object.getOwnPropertySymbols(q.where.id)[0]]),findOne:async q=>attempts.find(a=>a.MakeupLessonId===q.where.MakeupLessonId&&a.activeMarker===1),create:async(v,o)=>{assert.equal(o.transaction,tx);const row=writable({...v,id:99},'attempt');attempts.push(row);calls.push(['createAttempt',v]);return row}},
    TuitionLeaveReview:{findOne:async()=>null},TuitionBillItem:{findOne:async q=>q.where.ActiveLeaveAttendId&&credit?{id:9}:null},TeacherLeaveRequest:{findOne:async()=>null},AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);calls.push(['audit',v])}}}
  const calendar=load('calendarService',models,{'./teacherService':{},'./scheduleConflictService':{}})
  const makeup=load('makeupService',models)
  const rosterKey=empty?null:require('../services/rosterVersion').rosterKey(target,originals[0].StudentId,[],lessons.map(l=>({...l,Attend:originals.find(a=>a.id===l.AttendId)})))
  const args={rosterKey,courseId:3,calendarId:10,makeupId:50,assignmentVersion:3,attemptVersion:0,calendarStartAt:target.startAt.toISOString(),calendarEndAt:target.endAt.toISOString(),actorId:1,actorSessionVersion:3,status:'present'}
  return {calls,target,originals,lessons,attempts,mark:extra=>makeup.markAttempt({...args,...extra}),correct:extra=>makeup.correctCompletedAttempt({...args,attemptId:60,assignmentVersion:lessons[0].version,attemptVersion:attempts[0].version,correctionReason:'核對紙本',...extra}),complete:()=>calendar.completeCourseSession(3,10,{actorId:1,actorSessionVersion:3}),cancel:()=>calendar.cancelCourseSession(3,10,{actorId:1,actorSessionVersion:3})}
}
test('attempt evidence rejects source or target version changes, incomplete marks and unapproved absence',()=>{
  const f=fixture({status:'present'}),[lesson]=f.lessons,[source]=f.originals,[attempt]=f.attempts
  assert.equal(validEvidence(lesson,attempt,source,f.target),true);assert.equal(validEvidence(lesson,attempt,{...source,version:3},f.target),false)
  assert.equal(validEvidence(lesson,attempt,source,{...f.target,version:1}),false);assert.equal(validEvidence(lesson,attempt,{...source,status:'absent'},f.target),false)
  assert.equal(outcome({...attempt,recordedAt:null}),null);assert.equal(outcome({...attempt,attendanceStatus:'excused',attendanceReason:''}),null)
})
test('completion verifies every makeup before writing; present completes and missed returns to original pending',async()=>{
  const f=fixture({status:'present',secondStatus:null});assert.equal((await f.complete()).ok,false);assert.deepEqual(f.calls,[['lock']]);assert.equal(f.target.status,'scheduled')
  f.attempts[1].attendanceStatus='excused';f.attempts[1].attendanceReason='再次請假';f.attempts[1].recordedBy=1;f.attempts[1].recordedAt=new Date()
  assert.equal((await f.complete()).changed,true);assert.equal(f.target.status,'completed');assert.deepEqual(f.lessons.map(l=>l.state),['completed','pending']);assert.deepEqual(f.attempts.map(a=>a.state),['completed','missed']);assert.equal(f.lessons[1].TargetCalendarId,null);assert.equal(f.attempts[1].CalendarId,10);assert.equal(f.originals[1].status,'excused');assert.equal((await f.complete()).changed,false)
})
test('legacy completed or stale or credited evidence cannot be auto-completed',async()=>{
  for(const args of [{legacy:true,status:'present'},{stale:true,status:'present'},{credit:true,status:'present'}]){const f=fixture(args);assert.equal((await f.complete()).ok,false);assert.deepEqual(f.calls,[['lock']])}
})
test('actual teacher may mark but cannot change stale versions or use old schedule; admin late requires reason',async()=>{
  const f=fixture({nowPhase:'current',admin:false});assert.equal(await f.mark(),true);assert.equal(f.attempts[0].attendanceStatus,'present');assert.equal(await f.mark({status:'absent'}),false);assert.equal(await f.mark({attemptVersion:1,status:'absent'}),false);assert.equal(await f.mark({attemptVersion:1,status:'absent',correctionReason:'核對'}),true)
  for(const args of [{nowPhase:'current',admin:false,teacherId:8},{nowPhase:'late',admin:false},{nowPhase:'current',credit:true}]){const g=fixture(args);assert.equal(await g.mark(),false);assert.deepEqual(g.calls,[['lock']])}
  const late=fixture();assert.equal(await late.mark(),false);assert.equal(await late.mark({correctionReason:'逾時核對'}),true)
})
test('legacy current assignment may capture actual mark but never invent completed evidence; cancel preserves attempt',async()=>{
  const f=fixture({legacy:true,nowPhase:'current'});assert.equal(await f.mark(),true);assert.equal(f.attempts[0].provenance,'legacy_current');assert.equal(f.attempts[0].attendanceStatus,'present')
  assert.equal((await f.cancel()).changed,true);assert.equal(f.target.status,'cancelled');assert.equal(f.lessons[0].state,'pending');assert.equal(f.attempts[0].state,'cancelled');assert.equal(f.attempts[0].attendanceStatus,'present')
  const g=fixture({sourceReserved:true});assert.equal((await g.cancel()).ok,false);assert.deepEqual(g.calls,[['lock']])
})

test('standalone completion relies on each makeup attempt, not anchor class enrollment; empty or corrupted standalone is blocked',async()=>{
 const f=fixture({standalone:true,status:'present',secondStatus:'excused'});assert.equal((await f.complete()).ok,true);assert.deepEqual(f.lessons.map(l=>l.state),['completed','pending']);assert.equal(f.target.sessionKind,'standalone_makeup');assert.equal(f.originals[0].status,'excused')
 for(const g of [fixture({standalone:true,empty:true}),fixture({standalone:true,status:'present',formalTarget:true})]){assert.equal((await g.complete()).ok,false);assert.deepEqual(g.calls,[['lock']])}
 const h=fixture({standalone:true,nowPhase:'current',admin:false});assert.equal(await h.mark(),true);assert.equal((await h.cancel()).ok,false)
 const j=fixture({standalone:true,nowPhase:'current',status:'present'});assert.equal((await j.cancel()).changed,true);assert.equal(j.attempts[0].state,'cancelled')
})

test('completed makeup may be corrected to missed then back to present; preserves source and audit versions', async()=>{
 const f=fixture({status:'present',standalone:true}); assert.equal((await f.complete()).ok,true)
 const version=f.lessons[0].version, oldAttempt=f.attempts[0].version
 assert.equal(await f.correct({status:'absent'}),true)
 assert.equal(f.lessons[0].state,'pending');assert.equal(f.attempts[0].state,'missed');assert.equal(f.originals[0].status,'excused')
 assert.equal(f.attempts[0].resolutionVersion,version+1)
 const audit=f.calls.at(-1)[1];assert.equal(audit.action,'correct_completed');assert.equal(audit.before.attempt.attendanceStatus,'present');assert.equal(audit.after.attempt.attendanceStatus,'absent')
 assert.equal(await f.correct({assignmentVersion:version,attemptVersion:oldAttempt,status:'present'}),false)
 assert.equal(await f.correct({status:'present'}),true);assert.equal(f.lessons[0].state,'completed');assert.equal(f.attempts[0].state,'completed')
 assert.equal(require('../services/courseClosureRules').completedMakeupEvidence(f.lessons[0],f.attempts[0],f.originals[0],f.target),true)
})
test('missed resolved evidence cannot be corrected after reassignment or without a current admin and reason',async()=>{
 const f=fixture({status:'absent'});assert.equal((await f.complete()).ok,true)
 assert.equal(await f.correct({correctionReason:''}),false);assert.equal(await f.correct({actorSessionVersion:4}),false)
 f.lessons[0].version++;assert.equal(await f.correct(),false)
 const teacher=fixture({status:'absent',admin:false});teacher.target.status='completed';teacher.lessons[0].state='pending';assert.equal(await teacher.correct(),false)
})

test('missing or stale roster digest blocks makeup marking even when assignment versions still match',async()=>{
 const f=fixture({nowPhase:'current'});assert.equal(await f.mark({rosterKey:undefined}),false);assert.equal(await f.mark({rosterKey:'wrong'}),false);assert.equal(f.attempts[0].attendanceStatus,null)
})

test('retained makeup uses ended original period for actual teacher marking and completion without formal enrollment',async()=>{
 const f=fixture({leftStudent:true,standalone:true,nowPhase:'current',admin:false});assert.equal(await f.mark(),true);assert.equal(f.attempts[0].attendanceStatus,'present');assert.equal(f.originals[0].status,'excused')
 const g=fixture({leftStudent:true,standalone:true,status:'present'});assert.equal((await g.complete()).ok,true);assert.equal(g.lessons[0].state,'completed');assert.equal(g.originals[0].status,'excused')
})

test('read-only student makeup summary skips schedule candidates, rooms, teachers and attempts but retains compensation labels',async()=>{
 const calendar={id:11,CourseId:4,startAt:new Date('2026-11-01T01:00Z'),Course:{name:'數學'},Teacher:{name:'教師'}}
 const attend={id:20,StudentId:30,CalendarId:11,Student:{name:'學生'},Calendar:calendar,version:2,status:'excused',compensationCategory:'scheduled',MakeupLesson:{id:50,state:'scheduled',version:1,TargetCalendarId:12,target:{...calendar,id:12}}}
 const reads=[];const impossible=async()=>{throw Error('unnecessary summary query')}
 const models={Attend:{findAndCountAll:async q=>{reads.push(q);return {count:1,rows:[{...attend,toJSON:()=>attend}]}}},Calendar:{findAll:impossible},Teacher:{findAll:impossible},Classroom:{findAll:impossible},MakeupAttempt:{findAll:impossible},TuitionBillItem:{findAll:async()=>[]},TuitionLeaveReview:{findAll:async()=>[]}}
 const makeup=load('makeupService',models);const result=await makeup.list({studentId:30,resolution:'scheduled',offset:20,limit:20,readOnlySummary:true})
 assert.equal(reads[0].where.StudentId,30);assert.match(reads[0].where[Object.getOwnPropertySymbols(reads[0].where).find(s=>s.description==='and')][0],/='scheduled'$/);assert.equal(reads[0].attributes.include[0][1],'compensationCategory');assert.equal(reads[0].offset,20);assert.equal(result.count,1);assert.equal(result.rows[0].label,'已安排');assert.equal(result.rows[0].credit,'尚無折抵紀錄');assert.deepEqual(result.targets,[]);assert.deepEqual(result.teachers,[])
})
