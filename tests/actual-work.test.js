const test=require('node:test'),assert=require('node:assert/strict')
const {intervalProposal,intervalText}=require('../utils/actualWork')
const {parseProposal,effectiveDay}=require('../utils/clockCorrection')
const {createClockCorrectionService}=require('../services/clockCorrectionService')
const {createActualWorkController}=require('../controllers/actualWorkController')
const day='2026-12-03',text='14:00 - 15:30\n16:00 - 17:00',proposal=intervalProposal(text,day)
test('work intervals retain actual minutes and precision; overlap, reversed, adjacent and cross-day rejected',()=>{
 const events=parseProposal(proposal,day),data=effectiveDay(events,[],day);assert.equal(data.analysis.durationMs,150*60000);assert.equal(intervalProposal(intervalText(data.analysis.intervals),day),intervalProposal('14:00:00.000 - 15:30:00.000\n16:00:00.000 - 17:00:00.000',day))
 for(const value of ['','14:00 - 13:00','14:00 - 15:30\n15:00 - 16:00','14:00 - 15:30\n15:30 - 16:00','23:00 - 24:00','14:00 - 14:00','14:00 - 15:00\n12:00 - 13:00'])assert.equal(intervalProposal(value,day),null)
})
function fixture({mode='teaching_only',owner=2,pending=[],admin=true,now=()=>new Date('2026-12-04T02:00:00Z'),status=1}={}){
 const writes=[],tx={LOCK:{UPDATE:'UPDATE'},commit:async()=>{},rollback:async()=>{}}
 const service=createClockCorrectionService({now,sequelize:{transaction:async()=>tx,query:async()=>[[{id:1}]]},User:{findByPk:async()=>({isActive:true,isAdmin:admin,sessionVersion:1})},Teacher:{findByPk:async()=>({id:3,UserId:owner,status})},TeacherWorkPolicy:{findAll:async o=>{assert.equal(o.transaction,tx);return[{mode,effectiveOn:'2026-12-01'},{mode:'fixed',effectiveOn:'2026-12-05'}]}},TeacherClockEvent:{findAll:async()=>[]},TeacherClockCorrection:{findAll:async()=>pending,create:async v=>(writes.push(v),{id:9})},AuditLog:{create:async v=>writes.push(v)}})
 const input={teacherId:3,day,actor:{id:2,sessionVersion:1},proposal,reason:'實際工作',basis:effectiveDay([],pending,day).basis,direct:true}
 return {service,input,writes}
}
test('actual work is owner-only even for admin, historical policy scoped and always pending',async()=>{
 const f=fixture();assert.equal((await f.service.submitActualWork(f.input)).ok,true);assert.equal(f.writes[0].status,'pending');assert.equal(f.writes[0].reviewedBy,null);assert.equal(f.writes[1].action,'request')
 const o=fixture({owner:9});assert.equal((await o.service.submitActualWork(o.input)).code,'FORBIDDEN');assert.equal(o.writes.length,0)
 const m=fixture({mode:'fixed'});assert.equal((await m.service.submitActualWork(m.input)).code,'INVALID_POLICY');assert.equal(m.writes.length,0)
 assert.equal((await f.service.submitActualWork({...f.input,basis:'a'.repeat(64)})).code,'CORRECTION_STALE');assert.equal((await f.service.submitActualWork({...f.input,day:'2026-12-04'})).code,'INVALID_CORRECTION')
 const p=fixture({pending:[{id:1,status:'pending'}]});assert.equal((await p.service.submitActualWork(p.input)).code,'CORRECTION_PENDING')
})
test('controller submits authenticated teacher, not posted teacher id; rejects future day before service write',async()=>{
 const calls=[];const c=createActualWorkController({Teacher:{findOne:async o=>(assert.deepEqual(o.where,{UserId:2}),{id:3})},corrections:{submitActualWork:async b=>(calls.push(b),{ok:true})},today:()=> '2026-12-04'})
 const req={user:{id:2,isActive:true,isAdmin:true,sessionVersion:1},body:{teacherId:99,day,intervals:text,basis:'a'.repeat(64),reason:'work'},flash(){}}
 const res={req:{get:()=>''},vary(){},status(c){this.code=c;return this},send(){},redirect(c,url){this.url=url}}
 await c.submit(req,res);assert.equal(calls[0].teacherId,3);assert.equal(res.url,'/employee/actual-work?day='+day)
 await c.submit({...req,body:{...req.body,day:'2026-12-05'}},res);assert.equal(res.code,400);assert.equal(calls.length,1)
})

test('same-day actual work is pending only, rejects future intervals and inactive teachers; review waits until next date',async()=>{
 const current='2026-12-04',f=fixture({now:()=>new Date('2026-12-04T10:00:00Z')});const input={...f.input,day:current,basis:effectiveDay([],[],current).basis};
 assert.equal((await f.service.submitActualWork(input)).ok,true);assert.equal(f.writes[0].status,'pending');assert.equal((await f.service.submitActualWork({...input,proposal:'clock_in 17:00\nclock_out 18:01'})).code,'INVALID_CORRECTION');
 assert.equal((await f.service.submitActualWork({...input,day:'2026-12-05'})).code,'INVALID_CORRECTION');assert.equal((await f.service.review({...input,correctionId:9,decision:'approved'})).code,'INVALID_CORRECTION');
 const inactive=fixture({status:3,now:()=>new Date('2026-12-04T10:00:00Z')});assert.equal((await inactive.service.submitActualWork(input)).code,'FORBIDDEN');
})
