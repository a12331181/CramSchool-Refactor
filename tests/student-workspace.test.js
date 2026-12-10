const test=require('node:test'), assert=require('node:assert/strict'), Module=require('node:module')
const {presentAudit}=require('../services/auditQueryService')
const admin={id:1,isAdmin:true,isActive:true}, teacher={id:2,isAdmin:false,isActive:true}
function fixture({rows, bills, audit, periods, pending=2, compensation={pending}}={}) {
 const student={id:8,status:2}, calls=[]
 const period={id:1,StudentId:8,CourseId:7,startsAt:new Date('2025-01-01T00:00:00Z'),endsAt:new Date('2025-03-01T00:00:00Z'),startsOn:'2025-01-01',endsOn:'2025-03-01',status:'ended'}
 const models={Enrollment:{findAll:async q=>(calls.push(['period',q]),periods??[period])},Course:{findAll:async()=>[{id:7,name:'數學',isActive:true}]},sequelize:{query:async(sql,q)=>(calls.push(['makeupSummary',q.replacements.studentId]),[Object.entries(compensation).map(([category,total])=>({category,total}))])},AuditLog:{findAndCountAll:async q=>(calls.push(['audit',q]),{rows:audit??[],count:audit?.length??0})},User:{findAll:async()=>[{id:1,name:'管理員'}]}}
 const issued={bill:{id:1,billNo:'B1',status:'issued',billingMonth:'2025-02'},amount:6400,paymentStatus:{ok:true,paidAmount:2000,remainingAmount:4400,totalAmount:6400},refunds:{ok:true,refundedAmount:0}}
 const draft={bill:{id:2,draftNo:'D1',status:'draft'},amount:10000}
 const deps={'../models':models,'./studentService':{getAdminWorkspaceAttendancePage:async q=>{calls.push(['history',q]);const page=require('../services/studentAttendancePageRules').createAttendancePage({offset:q.offset,limit:q.limit,month:q.month,courseId:q.courseId,includeRows:!q.pendingOnly});page.add((rows??[{calendarId:1,startAt:new Date('2025-02-01T00:00:00Z'),status:'unmarked'},{calendarId:2,startAt:new Date('2025-02-02T00:00:00Z'),status:'unmarked',isCancelled:true}]).map(r=>({...r,courseId:7})));return page.result()}},'./makeupService':{list:async q=>(calls.push(['makeupList',q]),{rows:[],count:0})},'./tuitionReportService':{getStudentWorkspaceBilling:async q=>{calls.push(['billing',q]);const all=bills??[issued,draft],states=all.filter(r=>r.bill.status==='issued').map(r=>r.paymentStatus);calls.push(['paymentStatuses',states]);return {ok:true,balance:states.some(x=>!x?.ok)?null:states.reduce((n,x)=>n+x.remainingAmount,0),rows:q.includeRows?all.slice(q.offset,q.offset+q.limit):[],count:q.includeRows?all.length:0}}}}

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
 const f=fixture(), result=await f.read('billing');assert.equal(result.currentCourses.length,0);assert.equal(result.history.length,0);assert.equal((await f.read('courses')).history.length,1);assert.equal(result.pendingCount,1);assert.equal(result.pendingMakeups,2);assert.equal(result.balanceText,'NT$ 4,400');assert.equal(result.rows[1].remaining,'—');assert.deepEqual(f.calls.find(c=>c[0]==='paymentStatuses')[1],[f.issued.paymentStatus]);assert.equal(f.calls.find(c=>c[0]==='makeupSummary')[1],8)
})
test('workspace includes undecided compensation and review in global pending summary',async()=>{
 const f=fixture({pending:0,bills:[],rows:[],compensation:{unreviewed:3,pending:0,scheduled:0,credit:4,review:2,awaiting:1}});const r=await f.read('profile');assert.equal(r.pendingMakeups,0);assert.equal(r.absenceDecisions,3);assert.equal(r.compensationReview,2);assert.equal(r.hasPending,true);assert.equal(f.calls.find(c=>c[0]==='makeupSummary')[1],8)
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
 const g=fixture();await g.read('attendance');assert.equal(g.calls.find(c=>c[0]==='history')[1].pendingOnly,false);assert.equal(g.calls.find(c=>c[0]==='billing')[1].includeRows,false);assert.equal(f.calls.find(c=>c[0]==='billing')[1].includeRows,false)
})

test('student audit displays promotion year and teaching-note operation without exposing the note',()=>{
 const row={id:1,actorId:1,entityType:'Student',entityId:8,occurredAt:new Date(),action:'grade_promotion',before:{grade:'六年級',lastGradePromotionSchoolYear:null},after:{grade:'七年級',lastGradePromotionSchoolYear:115}}
 const grade=presentAudit(row);assert.ok(grade.changes.some(c=>c.label==='最近批次升級學年度'&&c.after==='115'))
 const note=presentAudit({...row,action:'update_teaching_note',before:{teachingNote:'old secret'},after:{teachingNote:'new secret',fields:['teachingNote']}});assert.equal(note.action,'修改教學備註');assert.doesNotMatch(JSON.stringify(note),/secret/)
})

// Exercise the actual report Service with mocked storage and financial readers.
test('workspace billing uses SQL page bounds and preserves verified global issued balance without reading historical ledgers',async()=>{
 const Op={gt:Symbol('gt'),in:Symbol('in')},tx={},calls=[]
 const issued=Array.from({length:205},(_,i)=>({id:i+1,status:'issued',totalAmount:500,billingMonth:'2026-11'}))
 const rows=[...issued,{id:206,status:'draft',totalAmount:99999,billingMonth:'2026-12'},{id:207,status:'void',totalAmount:1000,billingMonth:'2026-12'}]
 let invalid=false
 const TuitionBill={findAll:async q=>{assert.equal(q.transaction,tx);assert.equal(q.where.StudentId,8);calls.push(q);if(q.raw)return issued.filter(r=>r.id>q.where.id[Op.gt]).slice(0,q.limit);return rows.slice().sort((a,b)=>b.billingMonth.localeCompare(a.billingMonth)||b.id-a.id).slice(q.offset,q.offset+q.limit).map(r=>({toJSON:()=>r}))},count:async q=>{assert.equal(q.transaction,tx);assert.equal(q.where.StudentId,8);return rows.length}}
 const status=b=>invalid&&b.id===103?{ok:false}:{ok:true,totalAmount:b.totalAmount,paidAmount:200,remainingAmount:300}
 const {sumKnownAmounts}=(()=>{const file=require.resolve('../services/tuitionBillFinancialService'),old=Module._load;Module._load=function(r,p,...a){if(p?.filename===file){if(r==='sequelize')return{Op};if(r==='../models'||r.startsWith('./tuitionPayment')||r==='./tuitionRefundLedgerService')return{}}return old.call(this,r,p,...a)};try{return require(file)}finally{Module._load=old;delete require.cache[file]}})()
 const file=require.resolve('../services/tuitionReportService'),old=Module._load
 const deps={'sequelize':{Op,Transaction:{ISOLATION_LEVELS:{REPEATABLE_READ:'REPEATABLE READ'}}},'../models':{TuitionBill,sequelize:{transaction:async(opts,fn)=>{assert.equal(opts.readOnly,true);return fn(tx)}}},'./studentService':{getStudentReference:async(id,t)=>{assert.equal(t,tx);return {id}}},'./tuitionBillFinancialService':{sumKnownAmounts,getIssuedTuitionBillFinancialData:async(bills,t)=>{assert.equal(t,tx);assert.ok(bills.length<=20);calls.push(['ledger',bills.length]);return new Map(bills.filter(b=>b.status==='issued').map(b=>[b.id,{paymentStatus:status(b)}]))},getBillRefundAmounts:()=>({ok:true,refundedAmount:0})},'./tuitionPaymentStateService':{getIssuedTuitionBillPaymentStatuses:async(bills,t)=>{assert.equal(t,tx);assert.ok(bills.length<=100);return new Map(bills.map(b=>[b.id,status(b)]))}},'./tuitionCoursePaymentService':{},'./tuitionPaymentService':{},'./tuitionPricingService':{}}
 delete require.cache[file];Module._load=function(r,p,...a){return p?.filename===file&&Object.hasOwn(deps,r)?deps[r]:old.call(this,r,p,...a)}
 let service;try{service=require(file)}finally{Module._load=old;delete require.cache[file]}
 const header=await service.getStudentWorkspaceBilling({studentId:8});assert.equal(header.balance,205*300);assert.equal(header.rows.length,0);assert.equal(calls.length,3);assert.ok(calls.every(q=>q.raw&&q.limit===100))
 calls.length=0;const page=await service.getStudentWorkspaceBilling({studentId:8,offset:20,limit:20,includeRows:true});assert.equal(page.balance,header.balance);assert.equal(page.count,207);assert.equal(page.rows.length,20);assert.equal(calls[3].offset,20);assert.equal(calls[3].limit,20);assert.deepEqual(calls[4],['ledger',20]);assert.equal(page.rows[0].bill.id,187)
 invalid=true;assert.equal((await service.getStudentWorkspaceBilling({studentId:8})).balance,null)
})

test('makeup groups preserve each paginated row exactly once, distinguish undecided and unknown states',()=>{
 const file=require.resolve('../services/studentWorkspaceService'), original=Module._load
 Module._load=function(request,parent,...rest){if(parent?.filename===file&&['../models','./studentService','./tuitionReportService','./makeupService'].includes(request))return {};return original.call(this,request,parent,...rest)}
 let group;try{delete require.cache[file];group=require(file).groupMakeupRows}finally{Module._load=original;delete require.cache[file]}
 const rows=[{id:1,category:'unreviewed'},{id:2,category:'pending'},{id:3,category:'scheduled'},{id:4,category:'completed'},{id:5,category:'closed'},{id:6,category:'unexpected'},{id:7,category:'credit'},{id:8,category:'awaiting'}]
 assert.deepEqual(group(rows).flatMap(g=>g.rows.map(r=>r.id)),[1,2,3,4,5,7,8,6])
 assert.deepEqual(group([rows[2]],'scheduled').map(g=>g.key),['scheduled'])
})

test('student detail and mobile calendar keep sensitive controls and desktop/print data separate',()=>{
 const fs=require('node:fs'),path=require('node:path'),read=p=>fs.readFileSync(path.resolve(__dirname,'..',p),'utf8')
 const detail=read('views/admin/students/detail.handlebars'),profile=read('views/partials/workspace/student-profile.handlebars'),teacher=read('views/students/detail.handlebars'),calendar=read('views/school/schedule/index.handlebars')
 assert.match(detail,/student-profile hideProfileIdentity=true/);assert.match(profile,/\{\{#unless hideProfileIdentity\}\}/);assert.match(profile,/\{\{#if @root.ownerProfile\}\}/)
 assert.match(teacher,/\{\{#if ownerProfile\}\}\{\{#unless @root.user.isAdmin\}\}/)
 assert.match(calendar,/\{\{#if studentId\}\}<div class="stu-mobile-schedule/);assert.match(calendar,/\{\{#each printSessions\}\}/)
 assert.match(read('views/partials/workspace/month-calendar.handlebars'),/\{\{#if @root.studentId\}\}<a class="stu-mobile-date" href="\{\{dayUrl\}\}"/)
})

 test('workspace distinguishes malformed, future and overlapping ended periods from valid historical periods',async()=>{
 const row=(id,startsOn,endsOn)=>({id,StudentId:8,CourseId:7,status:'ended',startsOn,endsOn})
 const periods=[row(1,'2020-01-01','2020-02-01'),row(2,'2020-02-01','2020-03-01'),row(3,'2020-04-01',null),row(4,'2020-05-01','2099-01-01'),row(5,'2020-06-01','2020-07-01'),row(6,'2019-01-01','2019-02-01')]
 const result=await fixture({periods}).read('courses');assert.deepEqual(result.history.map(r=>r.status),['已結束','已結束','待核對','待核對','待核對','已結束'])
})

test('database acceptance comparator catches dropped attendance rows and wrong global pending count',()=>{
 const {assertAttendancePage}=require('../scripts/check-student')
 const {createAttendancePage}=require('../services/studentAttendancePageRules')
 const rows=Array.from({length:21},(_,i)=>({calendarId:i+1,courseId:7,startAt:new Date('2025-02-01T00:00:00Z'),status:i===0?'unmarked':'present'}))
 const options={offset:20,limit:20,includeRows:true};const page=createAttendancePage(options);page.add(rows);const result=page.result()
 assert.doesNotThrow(()=>assertAttendancePage(rows,result,options))
 assert.throws(()=>assertAttendancePage(rows,{...result,rows:[]},options),/Attendance page/)
 assert.throws(()=>assertAttendancePage(rows,{...result,pendingCount:0},options),/Global pending/)
 assert.throws(()=>assertAttendancePage([...rows,rows[0]],result,options),/Duplicate calendar/)
})
test('database acceptance comparator excludes draft from global issued balance and detects pagination mismatch',()=>{
 const {assertBillingPage}=require('../scripts/check-student')
 const rows=[{bill:{id:2,status:'draft'},amount:999},{bill:{id:1,status:'issued'},paymentStatus:{ok:true,remainingAmount:500}}]
 const full={ok:true,rows},page={ok:true,rows:[rows[1]],count:2,balance:500}
 assert.doesNotThrow(()=>assertBillingPage(full,page,1,1));assert.throws(()=>assertBillingPage(full,{...page,balance:1499},1,1),/Global issued balance/)
 assert.throws(()=>assertBillingPage(full,{...page,rows:[rows[0]]},1,1),/Billing page/)
})

test('deep attendance index reproduces the exact old page order without retaining preceding rows',()=>{
 const {createAttendancePage}=require('../services/studentAttendancePageRules')
 const rows=Array.from({length:1205},(_,i)=>({calendarId:i+1,courseId:i%7===0?8:7,startAt:i%9===0?null:new Date(Date.UTC(2025,1+(i%3),i%11+1,2,Math.floor(i%6),i%60)),legacyDate:i%9===0&&i%2===0?'2025-02-05':null,status:i%11===0?'unmarked':i%13===0?'review':'present',isCancelled:i%17===0}))
 const scan=fn=>{const ordered=rows.slice().reverse();for(let i=0;i<ordered.length;i+=100)fn(ordered.slice(i,i+100))}
 for(const options of [{offset:100,limit:20},{offset:600,limit:20},{offset:1100,limit:20},{offset:2000,limit:20},{offset:100,limit:20,month:'2025-02',courseId:7}]){
  const old=createAttendancePage({...options,includeRows:true});scan(batch=>old.add(batch))
  const compact=createAttendancePage({...options,includeRows:true,indexTimes:true});scan(batch=>compact.add(batch));const result=compact.result()
  assert.deepEqual(result.rows,[])
  const selection=compact.selectPage();scan(batch=>{if(!selection.done())selection.add(batch)})
  assert.deepEqual({...result,rows:selection.rows()},old.result())
 }
 // All records share the same displayed minute, so the ID tie-break matters.
 const tie=rows.map(r=>({...r,startAt:new Date('2025-02-01T00:00:00Z')})).reverse()
 const page=createAttendancePage({offset:1000,limit:20,includeRows:true,indexTimes:true});page.add(tie);const select=page.selectPage();select.add(tie)
 assert.deepEqual(select.rows().map(r=>r.calendarId),tie.slice(1000,1020).map(r=>r.calendarId))
})

test('database acceptance requires actual nonempty deep history and course pagination fixtures',()=>{
 const {missingFixtureCoverage}=require('../scripts/check-student')
 const base={checked:2,attendanceBoundary:true,billingBoundary:true,issuedSeen:true,deepAttendanceBoundary:false,courseHistoryBoundary:false}
 assert.deepEqual(missingFixtureCoverage(base),['>100 attendance rows for one student','>20 attendance rows in one student/course history'])
 assert.deepEqual(missingFixtureCoverage({...base,deepAttendanceBoundary:true,courseHistoryBoundary:true}),[])
 assert.ok(missingFixtureCoverage({...base,checked:1,attendanceBoundary:false,billingBoundary:false,issuedSeen:false}).length===6)
})
