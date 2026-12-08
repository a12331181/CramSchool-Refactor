const test=require('node:test'), assert=require('node:assert/strict'), Module=require('node:module')
const {canReadTimetableSession}=require('../policies/timetableAccess')
const scope={admin:false,teacherId:7,activeOwnedCourseIds:[1,5],pairs:[{StudentId:21,CourseId:1,access:'owner'},{StudentId:21,CourseId:2,access:'session',calendarId:12},{StudentId:22,CourseId:5,access:'owner'}]}
const row=(id,CourseId,TeacherId)=>({id,CourseId,TeacherId,startAt:new Date('2026-12-01T08:00Z'),endAt:new Date('2026-12-01T09:00Z')})
test('student schedule intersection applies to all four display modes',()=>{
 for(const mode of ['day','week','month','rooms']){
  const q={mode,studentId:21}
  assert.equal(canReadTimetableSession(scope,row(1,1,8),q),false)
  assert.ok(canReadTimetableSession(scope,row(12,2,7),q))
  assert.equal(canReadTimetableSession(scope,row(12,2,8),q),false)
  assert.equal(canReadTimetableSession(scope,row(13,2,7),q),false)
  assert.equal(canReadTimetableSession(scope,row(14,3,8),q),false)
  assert.equal(canReadTimetableSession(scope,row(15,5,7),q),false)
 }
})
test('teaching, classes and anonymous room metadata are distinct scopes',()=>{
 assert.ok(canReadTimetableSession(scope,row(1,8,7),{mode:'day'}));assert.equal(canReadTimetableSession(scope,row(1,1,8),{mode:'day'}),false)
 assert.ok(canReadTimetableSession(scope,row(1,1,8),{mode:'week',viewScope:'classes'}));assert.equal(canReadTimetableSession(scope,row(1,8,7),{mode:'week',viewScope:'classes'}),false)
 assert.ok(canReadTimetableSession(scope,row(1,8,9),{mode:'rooms'}));assert.equal(canReadTimetableSession({admin:false,teacherId:null,pairs:[]},row(1,8,9),{mode:'rooms'}),false)
 assert.ok(canReadTimetableSession({admin:true},row(1,8,9),{mode:'rooms',studentId:21}))
})
function loadService(models){
 const file=require.resolve('../services/timetableService'),original=Module._load;delete require.cache[file]
 const Op=Object.fromEntries(['gt','gte','lt','lte','in','ne','or','and'].map(k=>[k,Symbol(k)]))
 Module._load=function(request,parent,...rest){if(parent?.filename===file){if(request==='sequelize')return{Op};if(request==='../models')return models;if(request==='./makeupService')return{getStudentMakeupIds:async()=>new Set()}}return original.call(this,request,parent,...rest)}
 try{return require(file)}finally{Module._load=original;delete require.cache[file]}
}
test('service returns only authorized matching student rows, including date-only and all print sources',async()=>{
 const startAt=new Date('2026-12-01T08:00Z'),endAt=new Date('2026-12-01T09:00Z')
 const rows=[row(1,1,8),row(12,2,7),row(13,2,7),row(14,3,8),row(15,5,7)].map(r=>({...r,startAt,endAt,sessionKind:'regular',status:'scheduled',version:0}))
 const enrollments=[1,2,3,5].map(CourseId=>({StudentId:21,CourseId,status:'active',startsOn:'2026-11-01'}))
 const service=loadService({Calendar:{findAll:async q=>q.where.date?rows.map(r=>({...r,startAt:null,endAt:null,date:'2026-12-01'})):rows},Enrollment:{findAll:async()=>enrollments},SessionEnrollmentGrant:{findAll:async()=>[]},Course:{},Classroom:{},Teacher:{},User:{},Student:{}})
 for(const mode of ['day','week','month','rooms']){
  const result=await service.getSchedule({day:'2026-12-01',mode,studentId:21,accessScope:scope,metadataOnly:true})
  assert.deepEqual(result.sessions.map(s=>s.id),[12]);assert.deepEqual(result.legacy.map(s=>s.id),[])
  const classes=await service.getSchedule({day:'2026-12-01',mode,studentId:21,accessScope:scope,metadataOnly:true,viewScope:'classes'})
  assert.deepEqual(classes.sessions.map(s=>s.id),[1]);assert.deepEqual(classes.legacy.map(s=>s.id),[1])
 }
})

test('student filter never replaces selected teaching or class scope, including rooms',()=>{
 for(const mode of ['day','week','month','rooms']){
  const q={mode,studentId:21};
  assert.equal(canReadTimetableSession(scope,row(1,1,8),{...q,viewScope:'teaching'}),false)
  assert.equal(canReadTimetableSession(scope,row(12,2,7),{...q,viewScope:'teaching'}),true)
  assert.equal(canReadTimetableSession(scope,row(1,1,8),{...q,viewScope:'classes'}),true)
  assert.equal(canReadTimetableSession(scope,row(12,2,7),{...q,viewScope:'classes'}),false)
 }
})

test('student mobile date links preserve every validated filter and selected teacher scope',()=>{
 const {scheduleUrl}=require('../utils/monthCalendar')
 const url=new URL(scheduleUrl({date:'2026-12-12',mode:'day',viewScope:'classes',filters:{studentId:21,courseId:1,teacherId:8,classroomId:2},showCancelled:true}),'https://example.invalid')
 assert.equal(url.pathname,'/cramschool/timetable');assert.deepEqual(Object.fromEntries(url.searchParams),{date:'2026-12-12',mode:'day',viewScope:'classes',studentId:'21',courseId:'1',teacherId:'8',classroomId:'2',cancelled:'1'})
 const hidden=new URL(scheduleUrl({date:'2026-12-12',mode:'day',viewScope:'teaching',filters:{studentId:21}}),'https://example.invalid');assert.equal(hidden.searchParams.has('cancelled'),false)
})


test('teaching filter options exclude unrelated courses before fetching names; room and admin metadata remain available',async()=>{
 const all=[1,2,3,5,8], queries=[]
 const models={Calendar:{findAll:async q=>{assert.equal(q.where.TeacherId,7);return [{CourseId:1},{CourseId:2},{CourseId:8}]}},Course:{findAll:async q=>{queries.push(q);return all.filter(id=>!q.where||q.where.id.includes(id)).map(id=>({id}))}},Teacher:{findAll:async()=>[]},Classroom:{findAll:async()=>[]},Student:{findAll:async()=>[]}}
 const service=loadService(models)
 const ids=async(s,own,opts)=> (await service.filterOptions(s,own,opts)).courses.map(c=>c.id)
 assert.deepEqual(await ids(scope,true,{}),[1,2,8])
 assert.deepEqual(await ids(scope,true,{studentId:21}),[1,2])
 assert.deepEqual(await ids(scope,false,{classOnly:true}),[1,5])
 assert.deepEqual(await ids(scope,false,{}),all)
 assert.deepEqual(await ids({admin:true},false,{}),all)
 const before=queries.length
 assert.deepEqual(await ids({admin:false,teacherId:null,pairs:[]},true,{}),[]);assert.equal(queries.length,before)
})

test('today regular attendance uses actual status, confirmed enrollment and time, not presence of an Attend row',()=>{
 const {summarizeRegularAttendance}=require('../services/studentAttendanceState')
 const session={id:1,CourseId:2,TeacherId:7,status:'scheduled',sessionKind:'regular',startAt:new Date('2026-12-01T00:00Z'),endAt:new Date('2026-12-01T01:00Z')}
 const enrollments=[1,2,3,4,5].map(StudentId=>({id:StudentId,StudentId,CourseId:2,status:'active',startsOn:'2026-11-01'}))
 const attendance=[{StudentId:1,EnrollmentId:1,status:'unmarked'},{StudentId:2,EnrollmentId:999,status:'present'},{StudentId:3,EnrollmentId:3,status:'present'},{StudentId:4,EnrollmentId:4,status:'present'},{StudentId:4,EnrollmentId:4,status:'present'},{StudentId:9,EnrollmentId:9,status:'present'}]
 const summary=at=>summarizeRegularAttendance(session,enrollments,attendance,new Date(at).getTime())
 assert.deepEqual(summary('2026-12-01T02:00Z'),{marked:1,pending:2,overdue:2,review:3,inProgress:0,notStarted:0})
 assert.deepEqual(summary('2026-12-01T01:30Z'),{marked:1,pending:2,overdue:0,review:3,inProgress:0,notStarted:0})
 assert.deepEqual(summary('2026-12-01T00:30Z'),{marked:1,pending:0,overdue:0,review:3,inProgress:2,notStarted:0})
 assert.deepEqual(summary('2026-11-30T23:30Z'),{marked:0,pending:0,overdue:0,review:3,inProgress:0,notStarted:3})
 assert.deepEqual(summarizeRegularAttendance(session,enrollments,attendance,new Date('2026-12-01T02:00Z').getTime(),[{Attend:{StudentId:3}}]),{marked:0,pending:2,overdue:2,review:4,inProgress:0,notStarted:0})
})
