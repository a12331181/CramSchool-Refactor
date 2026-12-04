const test=require('node:test'),assert=require('node:assert/strict')
const {createPayrollLedgerService}=require('../services/payrollLedgerService')
const {digest}=require('../services/payrollStatementRules')
const {createPayrollStatementService}=require('../services/payrollStatementService')
function fixture(){
 const users=new Map([[1,{id:1,isActive:true,isAdmin:true,sessionVersion:1,userNo:'T2026001001'}],[2,{id:2,isActive:true,isAdmin:false,sessionVersion:1,userNo:'T2026001002'}],[3,{id:3,isActive:true,isAdmin:false,sessionVersion:1,userNo:'T2026001003'}]]),teacher={id:10,UserId:2,name:'Teacher'},rows=[],calls=[],audit=[],reviews=[],events=[],tx={LOCK:{UPDATE:'UPDATE'},commit:async()=>{},rollback:async()=>{}},Op={lt:Symbol('lt'),gt:Symbol('gt'),in:Symbol('in')}
 const db={Op,sequelize:{transaction:async(...args)=>typeof args.at(-1)==='function'?args.at(-1)(tx):tx,query:async(sql,o)=>{assert.match(sql,/ScheduleWrites/);assert.equal(o.transaction,tx);return [[{id:1}]]}},User:{findByPk:async n=>users.get(n)},Teacher:{findByPk:async n=>n===10?teacher:null,findOne:async q=>q.where.UserId===2?teacher:null,findAll:async()=>[teacher]},SalaryAgreement:{findAll:async()=>[{TeacherId:10},{TeacherId:10}]},PayrollStatement:{findOne:async q=>rows.find(r=>(!q.where.TeacherId||r.TeacherId===q.where.TeacherId)&&r.salaryMonth===q.where.salaryMonth),findByPk:async n=>rows.find(r=>r.id===n),findAll:async q=>rows.filter(r=>(!q.where.TeacherId||r.TeacherId===q.where.TeacherId)&&(!q.where.status||r.status===q.where.status)&&(!q.where.salaryMonth||r.salaryMonth===q.where.salaryMonth||q.where.salaryMonth[Op.lt]&&r.salaryMonth<q.where.salaryMonth[Op.lt]||q.where.salaryMonth[Op.gt]&&r.salaryMonth>q.where.salaryMonth[Op.gt])),create:async data=>{const r={...data,id:rows.length+1,update:async v=>Object.assign(r,v),get:()=>({...r})};rows.push(r);calls.push('create');return r}},PayrollReview:{findAll:async()=>reviews,create:async r=>reviews.push(r)},AuditLog:{create:async r=>audit.push(r)},PayrollEvent:{findAll:async()=>{calls.push('events');return events},findOne:async q=>events.find(e=>q.where.requestKey?e.requestKey===q.where.requestKey:e.PayrollStatementId===q.where.PayrollStatementId)??null,create:async r=>{const e={...r,id:events.length+1};events.push(e);return e}}}
 const fixed={readFixed:async()=>{calls.push('calculate');return {rows:[],issues:[],requiresAttendance:false,attendanceBasis:null}}},revenue={read:async()=>({rows:[],issues:[],sessions:[]}),forTeacher:()=>({rows:[],issues:[],differences:[]}),backfill:async()=>calls.push('backfill')},service=createPayrollStatementService(db,fixed,revenue,()=>new Date('2026-12-02T00:00:00Z'))
 return {users,rows,calls,service,audit,reviews,events,db}
}
test('worker creates one draft per teacher/month and does not overwrite a prior draft on rerun',async()=>{const f=fixture();await f.service.run();const snapshot=f.rows[0].snapshot;await f.service.run();assert.equal(f.rows.length,1);assert.equal(f.rows[0].salaryMonth,'2026-11');assert.equal(f.rows[0].snapshot,snapshot);assert.equal(f.calls.filter(x=>x==='calculate').length,1);assert.equal(f.calls.filter(x=>x==='backfill').length,2)})
test('own statement endpoint checks actual teacher ownership, verified status and live session version before loading ledger',async()=>{const f=fixture();await f.service.run();const owner=f.users.get(2),other=f.users.get(3),admin=f.users.get(1);assert.equal(await f.service.detail(owner,1,true),null);f.rows[0].status='verified';f.rows[0].publicationStatus='legacy';assert.equal(await f.service.detail(other,1,true),null);assert.equal(await f.service.detail(admin,1,true),null);assert.equal(await f.service.detail({...owner,sessionVersion:0},1,true),null);assert.equal(await f.service.detail(owner,1,false),null);assert.equal(f.calls.includes('events'),false);assert.equal((await f.service.detail(owner,1,true)).statement.id,1);assert.equal((await f.service.ownList(other)),null)})
const confirm={confirmed:'1',reason:'checked for publication'}
async function verifiedFixture(){
 const f=fixture();await f.service.run();const r=f.rows[0],admin=f.users.get(1)
 const result=await f.service.verify(admin,r.id,{version:0,sourceDigest:r.sourceDigest,employmentConfirmed:'1',manualDelta:'1000',manualReason:'approved',reason:'reviewed'})
 assert.equal(result.ok,true,result.code);return f
}
test('new verification stays hidden in owner list and detail until explicit admin publication; preserves snapshot and revision',async()=>{
 const f=await verifiedFixture(),r=f.rows[0],admin=f.users.get(1),owner=f.users.get(2),other=f.users.get(3),version=r.version,snapshot=r.snapshot,hash=digest(snapshot)
 assert.equal(r.publicationStatus,'pending');assert.deepEqual((await f.service.ownList(owner)).statements,[]);assert.equal(await f.service.detail(owner,r.id,true),null)
 assert.equal((await f.service.publish(owner,r.id,{version,...confirm})).code,'FORBIDDEN')
 assert.equal((await f.service.publish({...admin,sessionVersion:0},r.id,{version,...confirm})).code,'FORBIDDEN')
 assert.equal((await f.service.publish(admin,r.id,{version:version-1,...confirm})).code,'STALE')
 assert.equal((await f.service.publish(admin,r.id,{version,reason:'checked'})).code,'INVALID')
 assert.equal((await f.service.publish(admin,r.id,{version,...confirm})).ok,true)
 assert.equal(r.version,version);assert.equal(r.snapshot,snapshot);assert.equal(digest(r.snapshot),hash);assert.equal(r.amount,1000)
 assert.equal(f.audit.filter(a=>a.action==='publish').length,1);assert.equal(f.audit.at(-1).actorId,admin.id)
 assert.equal((await f.service.publish(admin,r.id,{version,...confirm})).code,'STALE');assert.equal((await f.service.revoke(admin,r.id,{version,reason:'undo'})).code,'PUBLICATION_LOCKED')
 assert.equal((await f.service.detail(owner,r.id,true)).statement.id,r.id);assert.equal(await f.service.detail(other,r.id,true),null);assert.equal((await f.service.ownList(owner)).statements[0].id,r.id)
 assert.equal(Object.hasOwn((await f.service.ownList(owner)).statements[0],'snapshot'),false)
})
test('pending verified snapshot can be revoked and reverified without publishing; corrupt snapshot cannot be published',async()=>{
 const f=await verifiedFixture(),r=f.rows[0],admin=f.users.get(1),owner=f.users.get(2),version=r.version,original=r.snapshot
 r.snapshot={...original,amount:999};assert.equal((await f.service.publish(admin,r.id,{version,...confirm})).code,'PAYROLL_SNAPSHOT_REVIEW');r.snapshot=original
 assert.equal((await f.service.revoke(admin,r.id,{version,reason:'review again'})).ok,true);assert.equal(r.status,'draft');assert.equal(r.publicationStatus,'pending');assert.equal(await f.service.detail(owner,r.id,true),null);assert.equal(f.reviews.at(-1).snapshot,original)
 assert.equal((await f.service.refresh(admin,{TeacherId:10,salaryMonth:r.salaryMonth,version:r.version})).ok,true)
 assert.equal((await f.service.verify(admin,r.id,{version:r.version,sourceDigest:r.sourceDigest,employmentConfirmed:'1',reason:'review again'})).ok,true)
 assert.equal(r.publicationStatus,'pending');assert.equal((await f.service.publish(admin,r.id,{version,...confirm})).code,'STALE')
})
test('legacy verified remains visible and immutable; admin employee history includes pending but owner never does',async()=>{
 const f=await verifiedFixture(),r=f.rows[0],admin=f.users.get(1),owner=f.users.get(2)
 const pending=await f.service.employeeHistory(admin,10);assert.equal(pending.statements[0].publicationLabel,'已核對・待公布');assert.equal(await f.service.employeeHistory(owner,10),null);assert.equal(await f.service.employeeHistory(admin,999),null)
 r.publicationStatus='legacy';assert.equal((await f.service.ownList(owner)).statements[0].publicationLabel,'已公布（舊版沿用）');assert.equal((await f.service.revoke(admin,r.id,{version:r.version,reason:'undo'})).code,'PUBLICATION_LOCKED')
})
test('ledger writes reject pending statements then accept partial and full payments after publication',async()=>{
 const f=await verifiedFixture(),r=f.rows[0],admin=f.users.get(1),owner=f.users.get(2),ledger=createPayrollLedgerService(f.db,()=>new Date('2026-12-02T00:00:00Z'))
 const pay={kind:'payment',amount:'400',cashOn:'2026-12-02',paymentMethod:'transfer',version:'0',reason:'pay',requestKey:'12345678-1234-4abc-8abc-123456789abc'}
 assert.equal((await ledger.record(admin,r.id,pay)).code,'NOT_PUBLISHED');assert.equal(f.events.length,0)
 assert.equal((await f.service.publish(admin,r.id,{version:r.version,...confirm})).ok,true)
 assert.equal((await ledger.record(admin,r.id,pay)).ok,true);assert.equal((await f.service.ownList(owner)).statements[0].paymentLabel,'部分發放');assert.equal((await f.service.ownList(owner)).statements[0].remaining,600)
 assert.equal((await ledger.record(admin,r.id,{...pay,amount:'600',version:'1',requestKey:'22345678-1234-4abc-8abc-123456789abc'})).ok,true)
 assert.equal((await f.service.ownList(owner)).statements[0].paymentLabel,'已結清');assert.equal(r.amount,1000)
})
test('legacy partially paid salary remains visible and accepts remaining payment without republishing',async()=>{
 const f=await verifiedFixture(),r=f.rows[0],admin=f.users.get(1),owner=f.users.get(2),ledger=createPayrollLedgerService(f.db,()=>new Date('2026-12-02T00:00:00Z'))
 r.publicationStatus='legacy'
 const pay={kind:'payment',amount:'300',cashOn:'2026-12-02',paymentMethod:'transfer',version:'0',reason:'pay',requestKey:'32345678-1234-4abc-8abc-123456789abc'}
 assert.equal((await ledger.record(admin,r.id,pay)).ok,true)
 const prior=(await f.service.ownList(owner)).statements[0],directory=await f.service.list(admin,r.salaryMonth)
 assert.equal(prior.remaining,700);assert.equal(prior.paymentLabel,'部分發放');assert.equal(directory.teachers[0].statement.remaining,700)
 assert.equal(await f.service.list(owner,r.salaryMonth),null);assert.equal((await f.service.publish(admin,r.id,{version:r.version,...confirm})).code,'STALE')
 assert.equal((await ledger.record(admin,r.id,{...pay,amount:'700',version:'1',requestKey:'42345678-1234-4abc-8abc-123456789abc'})).ok,true);assert.equal((await f.service.ownList(owner)).statements[0].remaining,0)
})
