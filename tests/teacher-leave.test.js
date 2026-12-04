const test=require('node:test'),assert=require('node:assert/strict')
const {scheduleWarnings}=require('../utils/workforceSchedule')
const {confirmationKey}=require('../utils/scheduleConflictConfirmation')
const {createTeacherLeaveService}=require('../services/teacherLeaveService')
const {parseTaipeiDateTime:time}=require('../utils/date')
const day='2026-12-01',slot=(start,end)=>({date:day,startAt:time(`${day}T${start}`),endAt:time(`${day}T${end}`),content:''})
const scheduled=slot('15:00','16:00'),policy={id:1,effectiveOn:day,mode:'fixed'},shift={id:3,TeacherWorkPolicyId:1,workDate:day,version:0,segments:[{start:840,end:960,breaks:[{start:900,end:930}]}]}
test('approved leave hard blocks only overlap; pending warning excludes private reason',()=>{
  const leave={...slot('15:30','16:30'),id:4,version:0,status:'approved',reason:'private'}
  assert.deepEqual(scheduleWarnings([scheduled], [leave],[policy],[shift]).blocked,[day]);assert.deepEqual(scheduleWarnings([slot('14:00','15:30')],[leave],[policy],[shift]).blocked,[])
  const w=scheduleWarnings([scheduled],[{...leave,status:'pending'}],[policy],[shift]).warnings;assert.ok(w.some(x=>x.code==='PENDING_LEAVE'));assert.ok(!JSON.stringify(w).includes('private'))
})
test('outside shift, planned break, missing policy and cross midnight warnings; teaching-only exempt',()=>{
  assert.deepEqual(scheduleWarnings([scheduled],[],[policy],[shift]).warnings.map(w=>w.code),['PLANNED_BREAK'])
  assert.ok(scheduleWarnings([slot('15:30','17:00')],[],[policy],[shift]).warnings.some(w=>w.code==='OUTSIDE_SHIFT'))
  assert.equal(scheduleWarnings([scheduled],[],[],[]).warnings[0].code,'POLICY_UNKNOWN')
  assert.deepEqual(scheduleWarnings([scheduled],[],[{...policy,mode:'teaching_only'}],[]).warnings,[])
  const cross={date:day,startAt:time(`${day}T23:30`),endAt:time('2026-12-02T00:30')};assert.ok(scheduleWarnings([cross],[],[policy],[shift]).warnings.some(w=>w.date==='2026-12-02'))
})
test('warning evidence changes confirmation key',()=>{
 const b={courseId:1,teacherId:2,classroomId:null,slots:[scheduled],conflicts:[]};assert.notEqual(confirmationKey(b),confirmationKey({...b,workforce:scheduleWarnings([scheduled],[],[policy],[shift]).warnings}))
})
function fixture({admin=true,owner=2,existing=null,completed=null,overlap=null}={}){
 const calls=[],tx={LOCK:{UPDATE:'UPDATE'},commit:async()=>calls.push('commit'),rollback:async()=>calls.push('rollback')};const row=existing&&{...existing,update:async v=>calls.push(v)}
 const service=createTeacherLeaveService({sequelize:{transaction:async()=>tx,query:async()=>[[{id:1}]]},User:{findByPk:async()=>({isActive:true,isAdmin:admin,sessionVersion:1})},Teacher:{findByPk:async()=>({id:3,UserId:owner,status:1})},TeacherLeaveType:{findByPk:async()=>({name:'事假',isActive:true})},TeacherLeaveRequest:{findOne:async()=>overlap,findByPk:async()=>row,create:async v=>{calls.push(v);return{id:6}}},Calendar:{findOne:async()=>completed},AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);calls.push(v)}},Op:{in:Symbol(),lt:Symbol(),gt:Symbol()}})
 return {calls,service,input:{teacherId:3,actor:{id:2,sessionVersion:1},typeId:1,start:`${day}T00:00`,end:'2026-12-03T00:00',reason:'reason'},review:{teacherId:3,actor:{id:2,sessionVersion:1},id:6,version:0,decision:'approved',reason:'review'}}
}
test('own multi-day request pending; no overlapping request or other teacher submission',async()=>{
 const f=fixture({admin:false});assert.equal((await f.service.submit(f.input)).ok,true);assert.equal(f.calls[0].status,'pending');assert.equal((f.calls[0].endAt-f.calls[0].startAt)/86400000,2)
 const o=fixture({admin:false,owner:7});assert.equal((await o.service.submit(o.input)).code,'FORBIDDEN');const p=fixture({overlap:{id:5}});assert.equal((await p.service.submit(p.input)).code,'DUPLICATE')
})
test('admin approves before scheduled conflict resolved but not over completed; stale and unauthorized rejected',async()=>{
 const row={id:6,TeacherId:3,status:'pending',version:0,...scheduled};const f=fixture({existing:row,owner:7});assert.equal((await f.service.review(f.review)).ok,true);assert.equal(f.calls[0].status,'approved');assert.equal(f.calls[1].before.status,'pending');assert.equal((await f.service.review({...f.review,version:1})).code,'STALE')
 const c=fixture({existing:row,owner:7,completed:{id:9}});assert.equal((await c.service.review(c.review)).code,'COMPLETED_CONFLICT');const o=fixture({existing:row,admin:false});assert.equal((await o.service.review(o.review)).code,'FORBIDDEN')
})
test('revocation retains before approval and version',async()=>{const f=fixture({owner:7,existing:{id:6,TeacherId:3,status:'approved',version:0,reviewReason:'prior',...scheduled}});assert.equal((await f.service.review({...f.review,decision:'revoked'})).ok,true);assert.equal(f.calls[1].before.reviewReason,'prior');assert.equal(f.calls[0].version,1)})

test('admin cannot review own leave, including revocation',async()=>{const f=fixture({existing:{id:6,TeacherId:3,status:'pending',version:0,...scheduled}});assert.equal((await f.service.review(f.review)).code,'SELF_REVIEW');assert.equal(f.calls.some(c=>c.status==='approved'),false);const a=fixture({existing:{id:6,TeacherId:3,status:'approved',version:0,...scheduled}});assert.equal((await a.service.review({...a.review,decision:'revoked'})).code,'SELF_REVIEW')})
