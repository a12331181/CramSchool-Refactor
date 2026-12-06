const test=require('node:test')
const assert=require('node:assert/strict')
const Module=require('node:module')
const {enrollmentPlan,compensationRows,validateDecisions,departureReason}=require('../services/studentDepartureRules')
const identity={actorId:5,actorSessionVersion:2}
const fixed=new Date('2026-12-06T01:00:00Z')
const source={id:10,CourseId:2,TeacherId:7,status:'completed',version:2,startAt:new Date('2025-11-01T01:00:00Z'),endAt:new Date('2025-11-01T02:00:00Z')}
const target={id:20,CourseId:2,TeacherId:7,status:'scheduled',version:2,startAt:new Date('2099-01-01T01:00:00Z'),endAt:new Date('2099-01-01T02:00:00Z')}
const course={id:2,name:'珠心算',isActive:true}
const period={id:9,StudentId:1,CourseId:2,status:'active',startsOn:'2020-01-01',endsOn:null}
const attend={id:11,StudentId:1,CalendarId:10,EnrollmentId:9,status:'excused',version:1}
const makeup={id:21,AttendId:11,state:'scheduled',TargetCalendarId:20,version:1}
function rows(overrides={}){return compensationRows({attends:[attend],makeups:[makeup],reviews:[],credits:[],calendars:[source,target],courses:[course],attempts:[],now:fixed,...overrides})}
test('departure ends only unique currently valid enrollment, rejects active ambiguity and future history',()=>{
 assert.deepEqual(enrollmentPlan([period],fixed),{end:[period],review:[]})
 for(const periods of [[period,{...period,id:8}],[{...period,startsOn:'2099-01-01'}],[{...period,status:'ended',endsOn:'2099-01-01'}],[{...period,startsOn:null}]])assert.deepEqual(enrollmentPlan(periods,fixed).review,[2])
 assert.deepEqual(enrollmentPlan([{...period,status:'ended',endsOn:'2025-01-01'}],fixed),{end:[],review:[]})
})
test('scheduled, pending, undecided, already-started, completed and credited compensation choices',()=>{
 assert.deepEqual(rows()[0].choices,['retain','cancel','close'])
 assert.deepEqual(rows({makeups:[{...makeup,state:'pending'}]})[0].choices,['retain','close'])
 assert.deepEqual(rows({makeups:[]})[0].choices,['retain','close'])
 assert.deepEqual(rows({makeups:[{...makeup,state:'completed'}]})[0].choices,[])
 assert.deepEqual(rows({credits:[{id:30,ActiveLeaveAttendId:11}]})[0].choices,['retain'])
 assert.equal(rows({credits:[{id:30,ActiveLeaveAttendId:11}]})[0].review,true)
 assert.deepEqual(rows({makeups:[],credits:[{id:30,ActiveLeaveAttendId:11}]})[0].choices,[])
 assert.deepEqual(rows({calendars:[source,{...target,startAt:source.startAt,endAt:source.endAt}]})[0].choices,['retain'])
 assert.deepEqual(rows({attempts:[{MakeupLessonId:21,activeMarker:1,attendanceStatus:'present'}]})[0].choices,['retain'])
 assert.deepEqual(rows({courses:[{...course,isActive:false}]})[0].choices,['retain'])
 assert.deepEqual(rows({attends:[{...attend,status:'absent'}],makeups:[]})[0].choices,[])
})
test('exact per-item decision set, cancellation reason and category required; no fabricated completion',()=>{
 const r=rows();assert.equal(validateDecisions(r,{},{}),null);assert.equal(validateDecisions(r,{'11':'retain','99':'close'},{}),null)
 assert.equal(validateDecisions(r,{'11':['retain']},{}),null);assert.equal(validateDecisions(r,{'11':'completed'},{}),null)
 assert.equal(validateDecisions(r,{'11':'cancel'},{}),null);assert.equal(validateDecisions(r,{'11':'close'},{'11':' '}),null)
 assert.equal(validateDecisions(r,{'11':'retain'},{}).length,1);assert.equal(validateDecisions(r,{'11':'cancel'},{'11':'家長取消'}).length,1)
 assert.equal(departureReason('其他',''),null);assert.equal(departureReason('bogus','reason'),null);assert.equal(departureReason('家庭因素','搬家'),'家庭因素：搬家')
})
function fixture({failDecision=0,auditFailure=false,admin=true,periods=[period],withMakeups=true}={}){
 const state={student:{id:1,studentNo:'S2026000001',name:'王同學',status:1,version:4},periods:structuredClone(periods),makeups:withMakeups?[{...makeup},{...makeup,id:22,AttendId:12}]:[],bills:[{id:30,StudentId:1,status:'issued',version:0,billNo:'B00000000001',totalAmount:600}],paid:100,audits:[]}
 const tx={LOCK:{UPDATE:'UPDATE'}}, calls=[]
 const plain=v=>structuredClone(v)
 const query=(value)=>({findAll:async q=>{assert.equal(q.transaction,tx);return plain(typeof value==='function'?value():value)}})
 const models={sequelize:{options:{timezone:'+00:00'},async transaction(options,fn){assert.equal(options.isolationLevel,'READ COMMITTED');const saved=plain(state);try{return await fn(tx)}catch(e){Object.assign(state,saved);calls.push('rollback');throw e}},query:async(sql,o)=>{assert.equal(o.transaction,tx);calls.push('lock');return [[{id:1}]]}},
  User:{findByPk:async(id,q)=>({id,isAdmin:admin,isActive:true,sessionVersion:2})},
  Student:{findByPk:async(id,q)=>{assert.equal(q.lock,'UPDATE');return {...state.student,update:async(v,o)=>{assert.equal(o.transaction,tx);Object.assign(state.student,v)}}}},
  Enrollment:{...query(()=>state.periods),update:async(v,o)=>{assert.equal(o.transaction,tx);const p=state.periods.find(p=>p.id===o.where.id);Object.assign(p,v);return [1]}},
  Course:query([course]),Calendar:query([source,target]),Attend:query(withMakeups?[attend,{...attend,id:12}]:[]),SessionEnrollmentGrant:query([]),
  MakeupLesson:query(()=>state.makeups),MakeupAttempt:query([]),TuitionLeaveReview:query([]),TuitionBillItem:query([]),
  TuitionBill:{findAll:async q=>{assert.equal(q.lock,'UPDATE');return plain(state.bills)}},
  AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);state.audits.push(v);if(auditFailure&&v.action==='departure')throw Error('audit failed')}}}
 const financial={getIssuedTuitionBillFinancialData:async(b,t)=>{assert.equal(t,tx);return new Map([[30,{payments:[{id:1,amount:state.paid}],paymentStatus:{ok:true,paidAmount:state.paid,remainingAmount:600-state.paid},refundLedger:{ok:true,rows:[],refundedAmount:0}}]])},summarizeStudentBillGroup:()=>({draftCount:0,issuedCount:1,paymentStatus:{ok:true,remainingAmount:600-state.paid},refunds:{ok:true}})}
 const m={update:async(v,t)=>{assert.equal(t,tx);calls.push(['makeup',v]);if(v.attendId===failDecision)return false;Object.assign(state.makeups.find(m=>m.AttendId===v.attendId),{state:v.state,version:v.version+1,TargetCalendarId:null});return true}}
 const file=require.resolve('../services/studentDepartureService'),original=Module._load
 delete require.cache[file]
 Module._load=function(request,parent,...args){if(parent?.filename===file){if(request==='sequelize')return {Op:{or:Symbol('or'),in:Symbol('in')},Transaction:{ISOLATION_LEVELS:{READ_COMMITTED:'READ COMMITTED'}}};if(request==='../models')return models;if(request==='./tuitionBillFinancialService')return financial;if(request==='./makeupService')return m}return original.call(this,request,parent,...args)}
 let service;try{service=require(file)}finally{Module._load=original;delete require.cache[file]}
 return {state,calls,preview:()=>service.previewDeparture(1,identity),depart:(confirmation,input={})=>service.departStudent(1,{confirmation,category:'家庭因素',confirmed:'1',decisions:withMakeups?{'11':'cancel','12':'close'}:{},decisionReasons:withMakeups?{'11':'家長取消','12':'確認結案'}:{},...input},identity)}
}
test('departure service preserves unpaid bills and history, applies individual decisions and ends enrollment atomically',async()=>{
 const f=fixture();const p=await f.preview();assert.equal(p.ok,true);assert.equal(p.preview.remaining,500);assert.equal(p.preview.allowed,true)
 const r=await f.depart(p.preview.confirmation);assert.equal(r.ok,true);assert.equal(f.state.student.status,2);assert.equal(f.state.student.version,5);assert.equal(f.state.periods[0].status,'ended');assert.ok(f.state.periods[0].endsAt instanceof Date);assert.deepEqual(f.state.makeups.map(m=>m.state),['pending','closed']);assert.equal(f.state.bills[0].totalAmount,600);assert.equal(f.state.paid,100);assert.equal(f.state.audits.at(-1).action,'departure')
})
test('changed payment evidence and missing decisions reject without writing',async()=>{
 const f=fixture();const p=await f.preview();f.state.paid=200;assert.equal((await f.depart(p.preview.confirmation)).reason,'STALE_PREVIEW');assert.equal(f.state.student.status,1);assert.deepEqual(f.state.audits,[])
 const p2=await f.preview();assert.equal((await f.depart(p2.preview.confirmation,{decisions:{}})).reason,'CONFIRMATION_REQUIRED');assert.equal(f.state.student.version,4)
})
test('later makeup refusal or audit failure rolls back all earlier decisions and status',async()=>{
 const f=fixture({failDecision:12});const p=await f.preview();assert.equal((await f.depart(p.preview.confirmation)).reason,'DECISION_CONFLICT');assert.deepEqual(f.state.makeups.map(m=>m.state),['scheduled','scheduled']);assert.equal(f.state.student.status,1);assert.equal(f.state.periods[0].status,'active');assert.ok(f.calls.includes('rollback'))
 const g=fixture({auditFailure:true});const p2=await g.preview();await assert.rejects(g.depart(p2.preview.confirmation),/audit failed/);assert.equal(g.state.student.status,1);assert.equal(g.state.periods[0].status,'active');assert.equal(g.state.audits.length,0);assert.deepEqual(g.state.makeups.map(m=>m.state),['scheduled','scheduled'])
})
test('departure without current enrollment or compensation is legal; revoked admin and malformed history denied',async()=>{
 const f=fixture({periods:[],withMakeups:false});const p=await f.preview();assert.equal((await f.depart(p.preview.confirmation)).ok,true)
 const g=fixture({admin:false});assert.equal((await g.preview()).reason,'FORBIDDEN')
 const h=fixture({periods:[{...period,startsOn:null}]});const p2=await h.preview();assert.equal(p2.preview.allowed,false);assert.equal((await h.depart(p2.preview.confirmation)).reason,'ENROLLMENT_REVIEW');assert.equal(h.state.student.status,1)
})
