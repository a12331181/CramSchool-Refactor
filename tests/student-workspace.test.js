const test=require('node:test'), assert=require('node:assert/strict'), Module=require('node:module')
const {presentAudit}=require('../services/auditQueryService')
const admin={id:1,isAdmin:true,isActive:true}, teacher={id:2,isAdmin:false,isActive:true}
function fixture({rows, bills, audit, pending=2}={}) {
 const student={id:8,status:2}, calls=[]
 const period={id:1,StudentId:8,CourseId:7,startsAt:new Date('2025-01-01T00:00:00Z'),endsAt:new Date('2025-03-01T00:00:00Z'),startsOn:'2025-01-01',endsOn:'2025-03-01',status:'ended'}
 const models={Enrollment:{findAll:async q=>(calls.push(['period',q]),[period])},Course:{findAll:async()=>[{id:7,name:'數學',isActive:true}]},Attend:{},MakeupLesson:{count:async q=>(calls.push(['makeup',q]),pending)},AuditLog:{findAndCountAll:async q=>(calls.push(['audit',q]),{rows:audit??[],count:audit?.length??0})},User:{findAll:async()=>[{id:1,name:'管理員'}]}}
 const issued={bill:{id:1,billNo:'B1',status:'issued',billingMonth:'2025-02'},amount:6400,paymentStatus:{ok:true,paidAmount:2000,remainingAmount:4400,totalAmount:6400},refunds:{ok:true,refundedAmount:0}}
 const draft={bill:{id:2,draftNo:'D1',status:'draft'},amount:10000}
 const deps={'../models':models,'./studentService':{getAdminWorkspaceAttendance:async q=>(calls.push(['history',q]),(rows??[{calendarId:1,startAt:new Date('2025-02-01T00:00:00Z'),status:'unmarked'},{calendarId:2,startAt:new Date('2025-02-02T00:00:00Z'),status:'unmarked',isCancelled:true}]).map(r=>({...r,courseId:7})))},'./makeupService':{list:async q=>(calls.push(['makeupList',q]),{rows:[],count:0})},'./tuitionReportService':{getStudentTuitionHistory:async q=>(calls.push(['billing',q]),{ok:true,rows:bills??[issued,draft]})},'./tuitionBillFinancialService':{combinePaymentStatuses:statuses=>(calls.push(['paymentStatuses',statuses]),statuses[0]??null)}}
 const file=require.resolve('../services/studentWorkspaceService'), original=Module._load;delete require.cache[file]
 Module._load=function(request,parent,...rest){if(parent?.filename===file&&Object.hasOwn(deps,request))return deps[request];return original.call(this,request,parent,...rest)}
 let service;try{service=require(file)}finally{Module._load=original;delete require.cache[file]}
 const read=(tab,viewer=admin,extra={})=>service.readWorkspace(student,viewer,{tab,offset:0,attendMonth:'',...extra})
 return {read,calls,issued,draft}
}
test('administrator workspace rejects teachers and disabled administrators before any read',async()=>{
 const f=fixture();assert.equal(await f.read('billing',teacher),null);assert.equal(await f.read('audit',{...admin,isActive:false}),null);assert.deepEqual(f.calls,[])
})
test('left student retains history, excludes cancelled pending attendance and draft amounts',async()=>{
 const f=fixture(), result=await f.read('billing');assert.equal(result.currentCourses.length,0);assert.equal(result.history.length,1);assert.equal(result.pendingCount,1);assert.equal(result.pendingMakeups,2);assert.equal(result.balanceText,'NT$ 4,400');assert.equal(result.rows[1].remaining,'—');assert.deepEqual(f.calls.find(c=>c[0]==='paymentStatuses')[1],[f.issued.paymentStatus]);assert.equal(f.calls.find(c=>c[0]==='makeup')[1].include[0].where.StudentId,8)
})
test('workspace attendance combines month/course filters and paginates after excluding cancellations from counts',async()=>{
 const rows=Array.from({length:21},(_,i)=>({calendarId:i+1,startAt:new Date('2025-02-01T00:00:00Z'),status:'present'}));rows.push({calendarId:22,startAt:new Date('2025-02-02T00:00:00Z'),status:'unmarked',isCancelled:true},{calendarId:23,startAt:new Date('2025-01-01T00:00:00Z'),status:'absent'})
 const f=fixture({rows});const result=await f.read('attendance',admin,{attendMonth:'2025-02',attendCourse:7,offset:20});assert.equal(result.count,22);assert.equal(result.rows.length,2);assert.equal(result.attendanceSummary[0].count,21);assert.equal(result.attendanceSummary[3].count,0)
 assert.equal((await f.read('attendance',admin,{attendCourse:9})).count,0)
})
test('student audit is scoped to exact Student entity and masks old raw personal values',async()=>{
 const audit=[{id:3,actorId:1,entityId:8,entityType:'Student',action:'update',occurredAt:new Date(),before:{name:'secret name',tel:'secret tel',teachingNote:'set',fields:['teachingNote']},after:{name:'different secret',tel:'another secret',teachingNote:'set',fields:['teachingNote']},reason:'更正'}]
 const f=fixture({audit});const result=await f.read('audit');const q=f.calls.find(c=>c[0]==='audit')[1];assert.deepEqual(q.where,{entityType:'Student',entityId:8});assert.equal(q.limit,20);assert.equal(result.rows[0].title,'學生管理 #8');assert.doesNotMatch(JSON.stringify(result.rows),/secret/);assert.ok(result.rows[0].changes.some(c=>c.label.includes('教學備註')))
 const direct=presentAudit({...audit[0],before:{name:'old'},after:{name:'new',fields:['name']}});assert.doesNotMatch(JSON.stringify(direct),/old|new/)
})

test('workspace requests a lightweight makeup summary and preserves resolution filter',async()=>{
 const f=fixture();await f.read('makeup',admin,{offset:20,makeupResolution:'scheduled'});const q=f.calls.find(c=>c[0]==='makeupList')[1];assert.equal(q.studentId,8);assert.equal(q.resolution,'scheduled');assert.equal(q.offset,20);assert.equal(q.limit,20);assert.equal(q.readOnlySummary,true)
 assert.equal(f.calls.find(c=>c[0]==='history')[1].pendingOnly,true)
 const g=fixture();await g.read('attendance');assert.equal(g.calls.find(c=>c[0]==='history')[1].pendingOnly,false)
})

test('student audit displays promotion year and teaching-note operation without exposing the note',()=>{
 const row={id:1,actorId:1,entityType:'Student',entityId:8,occurredAt:new Date(),action:'grade_promotion',before:{grade:'六年級',lastGradePromotionSchoolYear:null},after:{grade:'七年級',lastGradePromotionSchoolYear:115}}
 const grade=presentAudit(row);assert.ok(grade.changes.some(c=>c.label==='最近批次升級學年度'&&c.after==='115'))
 const note=presentAudit({...row,action:'update_teaching_note',before:{teachingNote:'old secret'},after:{teachingNote:'new secret',fields:['teachingNote']}});assert.equal(note.action,'修改教學備註');assert.doesNotMatch(JSON.stringify(note),/secret/)
})
