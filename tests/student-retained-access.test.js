const test=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module')
const {createResourceScope,studentIds,leftMakeupIds,canReadStudent,studentCourseIds}=require('../policies/resourceScope')
const {studentAccess,studentFields}=require('../policies/studentAccess')
const {canReadTimetableSession}=require('../policies/timetableAccess')
const {attemptData}=require('../services/makeupAttemptRules')
const Op=Object.fromEntries(['gt','gte','lt','lte','in','ne','or','and'].map(k=>[k,Symbol(k)]))
const now=new Date('2026-12-06T01:00:00Z'), shift=(d,m)=>new Date(d.getTime()+m*60000)
const original={id:8,CourseId:1,TeacherId:9,sessionKind:'regular',status:'completed',version:0,startAt:new Date('2026-11-15T01:00:00Z'),endAt:new Date('2026-11-15T02:00:00Z')}
const target={id:10,CourseId:2,TeacherId:7,sessionKind:'standalone_makeup',status:'scheduled',version:0,startAt:shift(now,60),endAt:shift(now,120)}
const source={id:11,StudentId:21,CalendarId:8,EnrollmentId:9,status:'excused',version:0}
const period={id:9,CourseId:1,StudentId:21,status:'ended',startsOn:'2026-11-01',endsOn:'2026-11-20'}
const lesson={id:12,AttendId:11,TargetCalendarId:10,state:'scheduled',version:1,unexcusedApproved:false,Attend:source}
const viewer={id:5,isActive:true,isAdmin:false}
function fixture({targetChanges={},sourceChanges={},lessonChanges={},credit=false,duplicate=false,attemptChanges={},legacy=false,originalActive=true,studentStatus=2,teacherId=7}={}){
 const t={...target,...targetChanges},a={...source,...sourceChanges},m={...lesson,...lessonChanges,Attend:a}
 const att={...attemptData(m,a,t,'assignment'),id:15,...attemptChanges}
 const models={Op,Teacher:{findAll:async()=>[{id:teacherId}]},Course:{findAll:async()=>[{id:1,isActive:true}],findByPk:async id=>({id,isActive:id!==1||originalActive})},
  Calendar:{findAll:async()=>[t],findByPk:async id=>id===8?original:t},Enrollment:{findAll:async q=>Array.isArray(q.where.CourseId)||q.where.CourseId===1?[period]:[]},SessionEnrollmentGrant:{findAll:async()=>[]},
  Attend:{findByPk:async()=>a,findAll:async()=>[]},MakeupLesson:{findAll:async q=>Array.isArray(q.where.TargetCalendarId)?[m]:duplicate?[m,{...m,id:13,AttendId:14}]:[m]},
  MakeupAttempt:{findAll:async()=>legacy?[]:[att]},TuitionLeaveReview:{findOne:async()=>null},TuitionBillItem:{findOne:async()=>credit?{id:30}:null},Student:{findAll:async q=>q.where.status===studentStatus&&q.where.id.includes(21)?[{id:21}]:[]}}
 return {get:createResourceScope(models),target:t}
}
test('left student has an isolated, exact assigned makeup scope, never ordinary class ownership',async()=>{
 const f=fixture();const scope=await f.get(viewer,now)
 assert.deepEqual(studentIds(scope),[]);assert.deepEqual(leftMakeupIds(scope),[21]);assert.deepEqual(studentCourseIds(scope,21),[2]);assert.equal(canReadStudent(scope,21),true)
 assert.equal(studentAccess(scope,21),'session');assert.equal(studentAccess(scope,21,1),null);assert.ok(!studentFields(studentAccess(scope,21)).includes('tel'))
 for(const mode of ['day','week','month','rooms']){
  assert.equal(canReadTimetableSession(scope,f.target,{mode,studentId:21}),true)
  for(const r of [{...f.target,id:11},{...f.target,TeacherId:8},{...f.target,status:'cancelled'},original])assert.equal(canReadTimetableSession(scope,r,{mode,studentId:21}),false)
 }
 assert.deepEqual(leftMakeupIds(await f.get(viewer,shift(f.target.startAt,-1440))),[21]);assert.deepEqual(leftMakeupIds(await f.get(viewer,shift(f.target.startAt,-1441))),[])
 assert.deepEqual(leftMakeupIds(await f.get(viewer,shift(f.target.endAt,29))),[21]);assert.deepEqual(leftMakeupIds(await f.get(viewer,shift(f.target.endAt,30))),[])
})
test('cancelled/reassigned/corrupt or duplicate makeup, credit reservation, revoked identity and source mismatch fail closed',async()=>{
 for(const opts of [{targetChanges:{status:'cancelled'}},{targetChanges:{TeacherId:8}},{sourceChanges:{status:'present'}},{sourceChanges:{EnrollmentId:99}},{attemptChanges:{assignmentVersion:99}},{attemptChanges:{calendarVersion:9}},{credit:true},{duplicate:true},{originalActive:false},{teacherId:8},{lessonChanges:{state:'closed'}}]){
  // DB would filter closed rows, but validation also checks the returned row.
  const f=fixture(opts);const s=await f.get(viewer,now);assert.equal(canReadStudent(s,21),false,JSON.stringify(opts))
 }
 const f=fixture();assert.equal(canReadStudent(await f.get({...viewer,isActive:false},now),21),false)
 const legacy=fixture({legacy:true});assert.deepEqual(leftMakeupIds(await legacy.get(viewer,now)),[21])
})
function loadStudent(models){
 const file=require.resolve('../services/studentService'),original=Module._load;delete require.cache[file]
 Module._load=function(request,parent,...rest){if(parent?.filename===file){if(request==='sequelize')return{Op};if(request==='../models')return models;if(request==='./profileImageService')return{};if(request==='./referenceNumberService')return{}}return original.call(this,request,parent,...rest)}
 try{return require(file)}finally{Module._load=original;delete require.cache[file]}
}
test('retained profile projects only necessary fields and does not fetch enrollment association',async()=>{
 const scope=await fixture().get(viewer,now),row={id:21,name:'學生',studentNo:'S2026000021',grade:'一年級',image:'/upload/safe.png',teachingNote:'備註',tel:'secret',address:'secret',administrativeNote:'secret'}
 const service=loadStudent({Student:{findOne:async q=>{assert.deepEqual(q.where,{id:21,status:2});assert.equal(q.raw,true);assert.ok(!q.include);assert.ok(!q.attributes.includes('tel'));return row}}})
 const result=await service.getStudentDetails(21,scope);assert.equal(result.retainedMakeup,true);assert.equal(result.ownerProfile,false);assert.deepEqual(result.enrolledCourses,[]);assert.equal(result.student.tel,undefined);assert.equal(result.student.administrativeNote,undefined);assert.equal(result.makeupSessions[0].calendarId,10)
 assert.equal(await service.getStudentDetails(22,scope),null)
})
test('former teacher can read only personally taught confirmed historical attendance; no profile link or future/cancelled data',async()=>{
 const historical={...original,TeacherId:7,Attends:[{id:11,EnrollmentId:9,status:'excused',reason:'請假'}]}
 const records=[historical,{...historical,id:9,TeacherId:8},{...historical,id:10,status:'cancelled'},{...historical,id:11,Attends:[{id:12,EnrollmentId:99,status:'present'}]},{...historical,id:12,startAt:new Date('2099-01-01T01:00Z'),endAt:new Date('2099-01-01T02:00Z')}]
 const service=loadStudent({Course:{findOne:async()=>({id:1,name:'A'})},Student:{findOne:async q=>{assert.deepEqual(q.attributes,['id','studentNo','name']);return {id:21,name:'學生'}}},Calendar:{findAll:async q=>{assert.equal(q.where.TeacherId,7);return records.map(r=>({id:r.id,get:()=>r}))}},Enrollment:{findAll:async()=>[period]},SessionEnrollmentGrant:{findAll:async()=>[]}})
 const scope={admin:false,teacherId:7,pairs:[],leftMakeupPairs:[]};const result=await service.getStudentAttendanceHistory({studentId:21,courseId:1,scope});assert.deepEqual(result.attends.map(r=>r.calendarId),[8]);assert.equal(result.canReadProfile,false);assert.equal(await service.getStudentDetails(21,scope),null)
})
test('direct photo URL checks active scope and separately verified retained scope',async t=>{
 const {createProfilePhoto}=require('../middlewares/profilePhoto'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path')
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'retained-photo-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const filename='12345678-1234-4123-8123-123456789abc.png';await fs.writeFile(path.join(dir,filename),Buffer.from('89504e470d0a1a0a','hex'))
 const f=fixture();let time=now;const seen=[]
 const photo=createProfilePhoto({Student:{findOne:async q=>{seen.push(q.where);return q.where.status===2&&q.where.id.includes(21)?{id:21}:null}},Teacher:{findOne:async()=>null},resourceScope:()=>f.get(viewer,time),getStorageConfig:()=>({uploadDir:dir})})
 const response=()=>({code:200,sendStatus(v){this.code=v;return this},set(){},type(){return this},send(v){this.data=v;return this}})
 const a=response();await photo({user:viewer,params:{filename}},a);assert.equal(a.code,200);assert.ok(a.data);assert.deepEqual(seen.at(-1).id,[21]);assert.equal(seen.at(-1).status,2)
 time=shift(f.target.endAt,30);const b=response();await photo({user:viewer,params:{filename}},b);assert.equal(b.code,404)
})

test('admin workspace batches across courses without borrowing another course enrollment; summary and detail pending counts agree',async()=>{
 const now=new Date('2026-12-01T00:00Z'), past={...original,startAt:new Date('2026-11-15T01:00Z'),endAt:new Date('2026-11-15T02:00Z')}
 const periods=[period,{...period,id:18,CourseId:2,startsOn:'2026-11-25',endsOn:'2026-11-30'},{...period,id:19,StudentId:99,CourseId:2}]
 const records=[{...past,id:1,Attends:[]},{...past,id:2,CourseId:2,Attends:[]},{...past,id:3,Attends:[{id:21,EnrollmentId:9,status:'present'}]},{...past,id:4,status:'cancelled',Attends:[{id:22,EnrollmentId:9,status:'unmarked'}]},{...past,id:5,Attends:[{id:23,EnrollmentId:9,status:'unmarked'}]},{...past,id:6,startAt:new Date('2099-01-01T01:00Z'),endAt:new Date('2099-01-01T02:00Z'),Attends:[]}]
 const reads=[];const admin={id:1,isActive:true,isAdmin:true}
 const service=loadStudent({Calendar:{findAll:async q=>{reads.push(['calendar',q]);assert.deepEqual(q.where.CourseId[Op.in],[1,2]);assert.equal(q.include[0].where.StudentId,21);return records.map(r=>({id:r.id,get:()=>r}))}},SessionEnrollmentGrant:{findAll:async q=>{reads.push(['grants',q]);assert.equal(q.where.StudentId,21);return []}}})
 const args={studentId:21,viewer:admin,periods,courseIds:[1,2],now}
 assert.equal(await service.getAdminWorkspaceAttendance({...args,viewer}),null);assert.equal(reads.length,0)
 assert.deepEqual(await service.getAdminWorkspaceAttendance({...args,courseIds:[]}),[]);assert.equal(reads.length,0)
 const full=await service.getAdminWorkspaceAttendance(args);assert.deepEqual(full.map(r=>r.calendarId),[1,3,4,5]);assert.equal(reads.length,2)
 const pending=await service.getAdminWorkspaceAttendance({...args,pendingOnly:true});assert.deepEqual(pending.map(r=>r.calendarId),[1,5]);assert.equal(reads.length,4);assert.ok(!reads[2][1].attributes.includes('content'));assert.ok(!reads[2][1].include[0].attributes.includes('reason'))
 assert.deepEqual(pending.map(r=>r.calendarId),full.filter(r=>r.status==='unmarked'&&!r.isCancelled).map(r=>r.calendarId))
})

test('active student makeup must pass the same evidence checks as retained makeup',async()=>{
 const valid=await fixture({studentStatus:1}).get(viewer,now);assert.deepEqual(studentIds(valid),[21]);assert.deepEqual(leftMakeupIds(valid),[]);assert.equal(valid.pairs.find(p=>p.StudentId===21).calendarId,10)
 for(const opts of [{sourceChanges:{EnrollmentId:99}},{credit:true},{duplicate:true},{attemptChanges:{assignmentVersion:99}},{originalActive:false}]){
  const scope=await fixture({...opts,studentStatus:1}).get(viewer,now);assert.equal(canReadStudent(scope,21),false,JSON.stringify(opts))
 }
})

test('active cross-class makeup profile exposes exact verified session without fabricating enrollment',async()=>{
 const scope=await fixture({studentStatus:1}).get(viewer,now)
 const service=loadStudent({Student:{findOne:async()=>({toJSON:()=>({id:21,name:'學生',EnrolledCourses:[],tel:'private'})})}})
 const result=await service.getStudentDetails(21,scope)
 assert.equal(result.ownerProfile,false);assert.deepEqual(result.enrolledCourses,[]);assert.equal(result.student.tel,undefined)
 assert.deepEqual(result.makeupSessions.map(s=>[s.courseId,s.calendarId]),[[2,10]])
})

test('admin history distinguishes invalid evidence, future records and legacy time from pending attendance',async()=>{
 const now=new Date('2026-11-15T03:00Z')
 const records=[{...original,id:1,Attends:[{id:1,EnrollmentId:9,status:'present'}]},
 {...original,id:2,Attends:[{id:2,EnrollmentId:99,status:'present'}]},
 {...original,id:3,Attends:[{id:3,EnrollmentId:9,status:null}]},
 {...original,id:4,Attends:[{id:4,EnrollmentId:9,status:'present'},{id:5,EnrollmentId:9,status:'absent'}]},
 {...original,id:5,status:'scheduled',startAt:new Date('2026-11-15T04:00Z'),endAt:new Date('2026-11-15T05:00Z'),Attends:[{id:6,EnrollmentId:9,status:'unmarked'}]},
 {...original,id:6,status:'scheduled',startAt:new Date('2026-11-15T02:30Z'),endAt:new Date('2026-11-15T03:30Z'),Attends:[]},
 {...original,id:7,Attends:[]},{...original,id:8,startAt:null,endAt:null,date:'2026-11-15',status:null,Attends:[]}]
 const service=loadStudent({Calendar:{findAll:async()=>records.map(r=>({id:r.id,get:()=>r}))},SessionEnrollmentGrant:{findAll:async()=>[]}})
 const args={studentId:21,viewer:{id:1,isActive:true,isAdmin:true},periods:[period],courseIds:[1],now}
 const full=await service.getAdminWorkspaceAttendance(args)
 assert.deepEqual(full.map(r=>[r.calendarId,r.status]),[[1,'present'],[2,'review'],[3,'review'],[4,'review'],[5,'not_started'],[6,'in_progress'],[7,'unmarked'],[8,'review']])
 assert.deepEqual((await service.getAdminWorkspaceAttendance({...args,pendingOnly:true})).map(r=>r.calendarId),[7])
})

test('owner history excludes mismatched and duplicate attendance instead of exposing a normal mark',async()=>{
 const records=[{...original,id:1,TeacherId:8,Attends:[{id:1,EnrollmentId:9,status:'present'}]},
 {...original,id:2,TeacherId:8,Attends:[{id:2,EnrollmentId:99,status:'present'}]},
 {...original,id:3,TeacherId:8,Attends:[{id:3,EnrollmentId:9,status:'present'},{id:4,EnrollmentId:9,status:'absent'}]},
 {...original,id:4,TeacherId:8,Attends:[{id:5,EnrollmentId:9,status:null}]}]
 const service=loadStudent({Course:{findOne:async()=>({id:1,name:'A'})},Student:{findOne:async()=>({id:21,name:'學生'})},Calendar:{findAll:async()=>records.map(r=>({id:r.id,get:()=>r}))},Enrollment:{findAll:async()=>[period]},SessionEnrollmentGrant:{findAll:async()=>[]}})
 const result=await service.getStudentAttendanceHistory({studentId:21,courseId:1,scope:{admin:false,teacherId:7,pairs:[{StudentId:21,CourseId:1,access:'owner'}]}})
 assert.deepEqual(result.attends.map(r=>[r.calendarId,r.status]),[[1,'present']])
})


test('workspace calendar scan keeps complete Attend rows, bounded query batches and global pending count across filtered pages',async()=>{
 const records=Array.from({length:205},(_,i)=>({...original,id:i+1,Attends:i===100?[{id:1,EnrollmentId:9,status:'present'},{id:2,EnrollmentId:9,status:'absent'}]:[]}))
 // Different course/time rows are filtered only after eligibility, never borrowed.
 records[0]={...records[0],startAt:new Date('2026-11-16T01:00Z'),endAt:new Date('2026-11-16T02:00Z')}
 const now=new Date('2026-12-01T00:00Z'),tx={},reads=[],detailReads=[]
 const service=loadStudent({sequelize:{transaction:async(opts,fn)=>{assert.equal(opts.readOnly,true);return fn(tx)}},Calendar:{findAll:async q=>{assert.equal(q.transaction,tx);assert.equal(q.include[0].required,false);if(q.where.id?.[Op.in]){assert.deepEqual(q.attributes,['id','content']);detailReads.push(q.where.id[Op.in]);return records.filter(r=>q.where.id[Op.in].includes(r.id)).map(r=>({id:r.id,get:()=>({...r,content:`內容 ${r.id}`,Attends:r.Attends.map(a=>({...a,reason:'不應顯示'}))})}))}assert.equal(q.subQuery,true);assert.equal(q.limit,100);assert.ok(!q.attributes.includes('content'));assert.ok(!q.include[0].attributes.includes('reason'));const cursor=q.where.id?.[Op.lt]??Infinity;reads.push(cursor);return records.filter(r=>r.id<cursor).sort((a,b)=>b.id-a.id).slice(0,q.limit).map(r=>({id:r.id,get:()=>r}))}},SessionEnrollmentGrant:{findAll:async q=>{assert.equal(q.transaction,tx);assert.ok(q.where.CalendarId[Op.in].length<=100);return []}}})
 const args={studentId:21,viewer:{id:1,isActive:true,isAdmin:true},periods:[period],courseIds:[1],now}
 const page=await service.getAdminWorkspaceAttendancePage({...args,offset:100,limit:20,month:'2026-11'})
 assert.deepEqual(reads,[Infinity,106,6,Infinity,106]);assert.equal(page.count,205);assert.equal(page.pendingCount,204);assert.equal(page.rows.length,20);assert.ok(page.rows.some(r=>r.calendarId===101&&r.status==='review'));assert.equal(page.attendanceSummary.find(r=>r.label==='待核對').count,1);assert.equal(detailReads.length,1);assert.equal(detailReads[0].length,20);assert.ok(page.rows.every(r=>r.content===`內容 ${r.calendarId}`));assert.equal(page.rows.find(r=>r.calendarId===101).reason,'')
 const filtered=await service.getAdminWorkspaceAttendancePage({...args,month:'2025-01'});assert.equal(filtered.count,0);assert.equal(filtered.pendingCount,204);assert.equal(detailReads.length,1)
})

test('historical attendance does not imply current roster access; active course and role must both allow it',async()=>{
 let isActive=true
 const historical={...original,TeacherId:7,Attends:[{id:11,EnrollmentId:9,status:'excused',reason:'請假'}]}
 const service=loadStudent({Course:{findOne:async q=>{assert.ok(q.attributes.includes('isActive'));return {id:1,name:'A',isActive}}},Student:{findOne:async()=>({id:21,name:'學生'})},Calendar:{findAll:async()=>[{id:8,get:()=>historical}]},Enrollment:{findAll:async()=>[period]},SessionEnrollmentGrant:{findAll:async()=>[]}})
 const base={admin:false,teacherId:7,pairs:[],leftMakeupPairs:[],ownedCourseIds:[],substituteCourseIds:[]}
 for(const [active,scope,allowed] of [[true,base,false],[true,{...base,ownedCourseIds:[1]},true],[true,{...base,substituteCourseIds:[1]},true],[false,{...base,ownedCourseIds:[1]},false],[false,{...base,admin:true},false]]){
  isActive=active;const result=await service.getStudentAttendanceHistory({studentId:21,courseId:1,scope});assert.equal(result.canReadRoster,allowed);assert.equal(result.attends.length,1)
 }
})

test('paged course history scans complete ordered calendars, keeps former-teacher authorization on empty deep pages and reads text only for selected rows',async()=>{
 const records=Array.from({length:205},(_,i)=>({...original,id:i+1,TeacherId:7,startAt:new Date(Date.UTC(2026,10,15,1,Math.floor(i/20))),endAt:new Date(Date.UTC(2026,10,15,2,Math.floor(i/20))),Attends:i===100?[{id:3,EnrollmentId:99,status:'present'}]:[{id:i+1,EnrollmentId:9,status:'excused',reason:`原因 ${i+1}`}],content:`內容 ${i+1}`}))
 records.push({...original,id:999,TeacherId:8,Attends:[{id:999,EnrollmentId:9,status:'present'}]})
 const tx={}, reads=[], texts=[]
 const service=loadStudent({sequelize:{transaction:async(opts,fn)=>{assert.equal(opts.readOnly,true);assert.equal(opts.isolationLevel,'REPEATABLE READ');return fn(tx)}},Course:{findOne:async()=>({id:1,name:'A',isActive:true})},Student:{findOne:async()=>({id:21,name:'學生'})},Enrollment:{findAll:async()=>[period]},SessionEnrollmentGrant:{findAll:async q=>{assert.equal(q.transaction,tx);assert.ok(q.where.CalendarId[Op.in].length<=100);return []}},Calendar:{findAll:async q=>{
  assert.equal(q.transaction,tx);assert.equal(q.include[0].required,false)
  if(q.where.id?.[Op.in]){assert.equal(q.where.TeacherId,7);texts.push(q.where.id[Op.in]);return records.filter(r=>q.where.id[Op.in].includes(r.id)).map(r=>({id:r.id,get:()=>r}))}
  assert.equal(q.limit,100);assert.equal(q.subQuery,true);assert.ok(!q.attributes.includes('content'));assert.ok(!q.include[0].attributes.includes('reason'))
  const base=q.where[Op.and]?.[0]??q.where;assert.equal(base.TeacherId,7)
  const terms=q.where[Op.and]?.[1]?.[Op.or];const last=terms?.[1];const time=last?.startAt, id=last?.id[Op.lt]
  reads.push(id??Infinity)
  return records.filter(r=>r.TeacherId===7&&(!last||r.startAt<time||(+r.startAt===+time&&r.id<id))).sort((a,b)=>b.startAt-a.startAt||b.id-a.id).slice(0,q.limit).map(r=>({id:r.id,get:()=>r}))
 }}})
 const args={studentId:21,courseId:1,scope:{admin:false,teacherId:7,pairs:[],leftMakeupPairs:[],ownedCourseIds:[],substituteCourseIds:[]},offset:100,limit:20}
 const result=await service.getStudentAttendanceHistory(args)
 const expected=records.filter(r=>r.TeacherId===7&&r.id!==101).sort((a,b)=>b.startAt-a.startAt||b.id-a.id).slice(100,120)
 assert.equal(result.count,204);assert.equal(result.canReadRoster,false);assert.equal(result.canReadProfile,false);assert.deepEqual(result.attends.map(r=>r.calendarId),expected.map(r=>r.id));assert.deepEqual(result.attends.map(r=>r.reason),expected.map(r=>r.Attends[0].reason));assert.equal(texts.length,1);assert.equal(texts[0].length,20);assert.equal(reads.length,3)
 const empty=await service.getStudentAttendanceHistory({...args,offset:1000});assert.equal(empty.count,204);assert.deepEqual(empty.attends,[]);assert.equal(texts.length,1)
})

test('paged administrator course history preserves null legacy dates after dated rows and the ID tie-break',async()=>{
 for(const timedCount of [84,105]){
 const records=Array.from({length:205},(_,i)=>({...original,id:i+1,startAt:i<timedCount?original.startAt:null,endAt:i<timedCount?original.endAt:null,date:'2026-11-15',Attends:[{id:i+1,EnrollmentId:9,status:'excused',reason:'請假'}],content:`內容 ${i+1}`}))
 const tx={},boundaries=[]
 const service=loadStudent({sequelize:{transaction:async(opts,fn)=>fn(tx)},Course:{findOne:async()=>({id:1,name:'A'})},Student:{findOne:async()=>({id:21})},Enrollment:{findAll:async()=>[period]},SessionEnrollmentGrant:{findAll:async()=>[]},Calendar:{findAll:async q=>{
  if(q.where.id?.[Op.in])return records.filter(r=>q.where.id[Op.in].includes(r.id)).map(r=>({id:r.id,get:()=>r}))
  const boundary=q.where[Op.and]?.[1];boundaries.push(boundary)
  let eligible=records
  if(boundary?.startAt===null)eligible=records.filter(r=>r.startAt===null&&r.id<boundary.id[Op.lt])
  else if(boundary?.[Op.or]){const tie=boundary[Op.or][1];eligible=records.filter(r=>r.startAt===null||r.startAt<tie.startAt||(+r.startAt===+tie.startAt&&r.id<tie.id[Op.lt]))}
  return eligible.slice().sort((a,b)=>Number(b.startAt)-Number(a.startAt)||b.id-a.id).slice(0,q.limit).map(r=>({id:r.id,get:()=>r}))
 }}})
 const result=await service.getStudentAttendanceHistory({studentId:21,courseId:1,scope:{admin:true},offset:80,limit:20})
 const expected=records.slice().sort((a,b)=>Number(b.startAt)-Number(a.startAt)||b.id-a.id).slice(80,100)
 assert.equal(result.count,205);assert.deepEqual(result.attends.map(r=>r.calendarId),expected.map(r=>r.id));if(timedCount<100)assert.equal(boundaries[1].startAt,null);else assert.ok(boundaries[1][Op.or].some(term=>term.startAt===null));assert.equal(boundaries[2].startAt,null)
 assert.ok(result.attends.filter(r=>r.startAt===null).every(r=>r.status==='review'&&r.reason===''))
 }
})
