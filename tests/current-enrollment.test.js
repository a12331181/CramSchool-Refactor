const test = require('node:test')
const assert = require('node:assert/strict')
const { currentMembership, currentMemberships } = require('../services/currentEnrollmentRules')
const now = new Date('2026-12-05T08:00:00Z')
const active = {id:1,StudentId:1,CourseId:2,startsOn:'2026-12-05',startsAt:new Date('2026-12-05T07:00:00Z'),endsOn:null,endsAt:null,status:'active'}
test('current membership uses precise time and excludes closed or malformed active intervals',()=>{
 assert.equal(currentMembership([active],now).state,'active')
 assert.equal(currentMembership([{...active,startsAt:new Date('2026-12-05T09:00:00Z')}],now).state,'review')
 assert.equal(currentMembership([{...active,endsOn:'2026-12-06'}],now).state,'review')
 assert.equal(currentMembership([{...active,startsOn:null}],now).state,'review')
 assert.equal(currentMembership([active,{...active,id:2}],now).state,'review')
})
test('ended history remains independent; overlap is not a current membership',()=>{
 const ended={...active,id:2,startsOn:'2026-12-01',startsAt:null,endsOn:'2026-12-05',endsAt:new Date('2026-12-05T07:00:00Z'),status:'ended'}
 assert.equal(currentMembership([ended],now).state,'none')
 assert.deepEqual(currentMemberships([ended,active],now),[active])
 assert.equal(currentMembership([active,{...ended,endsAt:new Date('2026-12-05T09:00:00Z')}],now).state,'review')
})
const { evaluateEnrollmentConflicts: inspect } = require('../services/studentEnrollmentConflictRules')
const d = h => new Date(`2026-12-05T${h}:00Z`)
const slot = (id,CourseId,start,end,extra={})=>({id,CourseId,startAt:d(start),endAt:d(end),status:'scheduled',...extra})
const candidate=slot(1,2,'09:00','10:00')
const old={...active,CourseId:3}
const run=(sessions,extras={})=>inspect({courseId:2,now,sessions,periods:[old],...extras})
test('candidate checks current overlapping regular and same-course sessions; adjacent and cancelled are allowed',()=>{
 assert.equal(run([candidate,slot(2,3,'08:30','09:30')]).conflicts.length,1)
 assert.equal(run([candidate,slot(2,2,'09:30','10:30')]).conflicts.length,1)
 assert.equal(run([candidate,slot(2,3,'10:00','11:00')]).conflicts.length,0)
 assert.equal(run([candidate,slot(2,3,'09:30','10:30',{status:'cancelled'})]).conflicts.length,0)
})
test('scheduled standalone and same physical makeup conflicts; no future class is allowed',()=>{
 assert.equal(run([candidate,slot(2,4,'09:30','10:30',{sessionKind:'standalone_makeup'})],{makeupIds:[2]}).conflicts.length,1)
 assert.equal(run([candidate],{makeupIds:[1]}).conflicts.length,1)
 assert.deepEqual(run([]),{review:[],conflicts:[],scheduledCount:0})
})
test('unknown future time requires review while historical date-only is ignored',()=>{
 assert.deepEqual(run([{id:3,CourseId:2,date:'2026-12-06',startAt:null,endAt:null,status:null}]).review,[3])
 assert.deepEqual(run([{id:3,CourseId:2,date:'2026-12-01',startAt:null,endAt:null,status:null}]).review,[])
})
const { withdrawalSessions, withdrawalToken, acceptedToken } = require('../services/enrollmentWithdrawalRules')
test('withdrawal excludes cancelled/standalone and separates already started from future; keeps pending history',()=>{
 const sessions=withdrawalSessions({calendars:[slot(5,2,'07:30','08:30'),candidate,slot(3,2,'10:00','11:00',{status:'cancelled'}),slot(4,2,'11:00','12:00',{sessionKind:'standalone_makeup'})],periods:[active],grants:[],attends:[],enrollmentId:active.id,now})
 assert.deepEqual(sessions.past.map(s=>s.id),[5]);assert.deepEqual(sessions.future.map(s=>s.id),[1])
 assert.equal(sessions.pending.length,0);assert.equal(sessions.ongoing.length,1);assert.equal(sessions.review.length,0)
})
test('withdrawal confirmation binds actor and exact evidence',()=>{
 const key=withdrawalToken(1,[1,'draft',2]);assert.equal(acceptedToken(key,withdrawalToken(1,[1,'draft',2])),true)
 assert.equal(acceptedToken(key,withdrawalToken(2,[1,'draft',2])),false)
 assert.equal(acceptedToken(key,withdrawalToken(1,[1,'issued',3])),false)
 assert.equal(acceptedToken({},key),false)
})
test('withdrawal distinguishes ambiguous/legacy sessions and completed marking',()=>{
 const past=slot(5,2,'07:30','08:30')
 const params={calendars:[past,{id:6,CourseId:2,date:'2026-12-05',status:null}],periods:[active],grants:[],attends:[{CalendarId:5,EnrollmentId:1,status:'present'}],enrollmentId:1,now}
 const result=withdrawalSessions(params)
 assert.equal(result.past.length,1);assert.equal(result.pending.length,0);assert.equal(result.review.length,1)
 assert.equal(withdrawalSessions({...params,periods:[active,{...active,id:2}]}).review.length,2)
})
test('withdrawal impact reads only selected course financial records and preserves compensation',async()=>{
 const Module=require('node:module'), path=require.resolve('../services/enrollmentWithdrawalService'), original=Module._load
 const tx={LOCK:{UPDATE:'UPDATE'}}
 const past=slot(5,2,'07:30','08:30'), upcoming=slot(6,2,'09:00','10:00'), makeupTarget=slot(7,3,'11:00','12:00')
 const bills=[{id:1,StudentId:1,billingMonth:'2026-12',status:'draft',version:1,totalAmount:1200,draftNo:'D1'}, {id:2,StudentId:1,billingMonth:'2026-12',status:'issued',version:2,totalAmount:800,billNo:'B2'}, {id:3,StudentId:1,billingMonth:'2026-12',status:'issued',version:3,totalAmount:900,billNo:'B3'}]
 let attemptVersion=1,paymentId=10,refundId=20,allocationAmount=400
 const models={Payment:{findAll:async q=>{assert.deepEqual(q.where.TuitionBillId,[1,2]);return [{id:paymentId,amount:400}]}},TuitionBillRefund:{findAll:async()=>[{id:refundId,amount:100}]},TuitionPaymentAllocation:{findAll:async()=>[{id:44,amount:allocationAmount}]},TuitionBillRefundAllocation:{findAll:async()=>[]},MakeupAttempt:{findAll:async q=>{assert.deepEqual(q.where.MakeupLessonId,[20]);return [{id:30,version:attemptVersion}]}},Calendar:{findAll:async q=>q.where.CourseId?[past,upcoming]:[makeupTarget]},Course:{findAll:async()=>[]},Enrollment:{findAll:async()=>[active]},SessionEnrollmentGrant:{findAll:async()=>[]},Attend:{findAll:async()=>[{id:10,CalendarId:5,EnrollmentId:1,StudentId:1,status:'excused',version:0}]},MakeupLesson:{findAll:async()=>[{id:20,AttendId:10,TargetCalendarId:7,state:'scheduled',version:1}]},TuitionLeaveReview:{findAll:async()=>[]},TuitionBill:{findAll:async q=>{assert.equal(q.lock,'UPDATE');return bills}},TuitionBillItem:{findAll:async q=>q.where.CourseId?[{id:100,TuitionBillId:1,CourseId:2},{id:101,TuitionBillId:2,CourseId:2}]:[]}}
 Module._load=function(request,parent,...args){
   if(parent?.filename===path){if(request==='sequelize')return {Op:{in:Symbol('in'),or:Symbol('or')}};if(request==='../models')return models;if(request==='./tuitionBillFinancialService')return {getIssuedTuitionBillFinancialData:async (rows,t)=>{assert.equal(t,tx);assert.deepEqual(rows.map(r=>r.id),[1,2]);return new Map([[2,{paymentStatus:{ok:true,paidAmount:400,remainingAmount:400,totalAmount:800},payments:[{id:paymentId,amount:400}],refundLedger:{ok:true,refundedAmount:100,rows:[{id:refundId,amount:100}]}}]])}};if(request==='./tuitionPaymentStateService')return {getTuitionBillPaymentState:()=> 'partial'}}
   return original.call(this,request,parent,...args)
 }
 let service;try{delete require.cache[path];service=require(path)}finally{Module._load=original;delete require.cache[path]}
 const result=await service.readWithdrawalImpact({student:{id:1,version:0,status:1},course:{id:2,type:'依月計費',price:800,isActive:true},enrollment:active,periods:[active],now,transaction:tx})
 assert.equal(result.monthly,true);assert.equal(result.sessions.future.length,1);assert.equal(result.sessions.pending.length,0)
 assert.equal(result.compensation[0].label,'已安排補課（保留）');assert.equal(result.bills.length,2);assert.equal(result.bills[1].remaining,400);assert.equal(result.lastCourse,true)
 assert.equal(bills[1].totalAmount,800)
 const args={student:{id:1,version:0,status:1},course:{id:2,type:'依月計費',price:800,isActive:true},enrollment:active,periods:[active],now,transaction:tx}
 const token=withdrawalToken(1,result.evidence)
 assert.equal(withdrawalToken(1,(await service.readWithdrawalImpact(args)).evidence),token)
 attemptVersion++
 const next=await service.readWithdrawalImpact(args)
 assert.notEqual(withdrawalToken(1,next.evidence),token)
 paymentId++
 const paid=await service.readWithdrawalImpact(args)
 assert.notEqual(withdrawalToken(1,paid.evidence),withdrawalToken(1,next.evidence))
 refundId++
 const refunded=await service.readWithdrawalImpact(args)
 assert.notEqual(withdrawalToken(1,refunded.evidence),withdrawalToken(1,paid.evidence))
 allocationAmount--
 assert.notEqual(withdrawalToken(1,(await service.readWithdrawalImpact(args)).evidence),withdrawalToken(1,refunded.evidence))
})

test('withdrawal treats exact start as started and exact end as pending, invalid marks as review',()=>{
 const result=withdrawalSessions({calendars:[slot(10,2,'08:00','09:00'),slot(11,2,'07:30','08:00'),slot(12,2,'07:10','07:50'),slot(13,2,'09:00','10:00')],periods:[active],grants:[],attends:[{CalendarId:12,EnrollmentId:99,status:'present'}],enrollmentId:1,now})
 assert.deepEqual(result.past.map(s=>s.id),[10,11,12]);assert.deepEqual(result.ongoing.map(s=>s.id),[10]);assert.deepEqual(result.pending.map(s=>s.id),[11]);assert.deepEqual(result.review.map(s=>s.id),[12]);assert.deepEqual(result.future.map(s=>s.id),[13])
})

test('student attendance overdue flag respects inclusive write boundary and excludes invalid status',()=>{
 const {isOverdueAttendance}=require('../services/studentAttendanceState')
 const session=slot(10,2,'07:00','08:00'), boundary=d('08:30').getTime()
 assert.equal(isOverdueAttendance(session,'unmarked',boundary),false)
 assert.equal(isOverdueAttendance(session,'unmarked',boundary+1),true)
 assert.equal(isOverdueAttendance(session,'review',boundary+1),false)
})

test('enrollment conflicts include actual overlapping attendance without a usable enrollment link',()=>{
 const other=slot(2,9,'09:30','10:30')
 assert.equal(run([candidate,other],{attendanceIds:[2]}).conflicts.length,1)
 assert.equal(run([candidate],{attendanceIds:[1]}).review.includes(1),true)
 assert.equal(run([candidate,{...other,status:'cancelled'}],{attendanceIds:[2]}).conflicts.length,0)
})
