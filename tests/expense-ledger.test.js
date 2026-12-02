const test=require('node:test'),assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const {eventInput,ledgerState,proposedChange}=require('../services/expenseLedgerRules')
const now=new Date('2026-12-02T05:00:00Z'),today='2026-12-02',base={id:1,initialAmount:1000,amount:1000,version:0,isCancelled:false}
function input(kind,extra={}){return {kind,amount:200,cashOn:'2026-12-01',paymentMethod:'cash',...extra}}
function apply(o,rows,i){const c=proposedChange(o,rows,i,today,now);assert.equal(c.ok,true,c.code);return [{...o,...c.next},[...rows,{...i,id:rows.length+1,recordedAt:now}]]}
test('expense payments, supplier refunds and corrections have distinct meanings',()=>{
 let [o,rows]=apply(base,[],input('payment',{amount:600}));[o,rows]=apply(o,rows,input('refund',{sourceEventId:1}));let s=ledgerState(o,rows,today);assert.deepEqual([s.paid,s.refunded,s.net,s.remaining],[600,200,400,600]);assert.equal(proposedChange(o,rows,input('correct',{correctsEventId:1}),today,now).ok,false);[o,rows]=apply(o,rows,input('correct',{correctsEventId:2}));s=ledgerState(o,rows,today);assert.deepEqual([s.paid,s.refunded,s.remaining],[600,0,400]);[o,rows]=apply(o,rows,input('correct',{correctsEventId:1}));assert.equal(ledgerState(o,rows,today).paid,0);assert.equal(proposedChange(o,rows,input('correct',{correctsEventId:1}),today,now).ok,false)
})
test('prevents overpayment, refund over source, underadjustment and cancelling paid obligations',()=>{
 const [o,rows]=apply(base,[],input('payment',{amount:600}));for(const i of [input('payment',{amount:401}),input('refund',{sourceEventId:1,amount:601}),input('refund',{sourceEventId:1,cashOn:'2026-11-30'}),input('adjust',{amount:599}),input('adjust',{amount:null}),input('cancel')])assert.equal(proposedChange(o,rows,i,today,now).ok,false,i.kind)
 const [a,history]=apply(o,rows,input('adjust',{amount:700}));assert.equal(ledgerState(a,history,today).remaining,100);assert.equal(base.amount,1000)
})
test('unknown is not zero; request digest and future payment validation',()=>{
 const o={...base,initialAmount:null,amount:null};assert.equal(ledgerState(o,[],today).remaining,null);assert.equal(proposedChange(o,[],input('payment'),today,now).ok,false);const [zero,rows]=apply(o,[],input('adjust',{amount:0}));assert.equal(ledgerState(zero,rows,today).remaining,0)
 const b={...input('payment'),reason:'付款',version:'0',requestKey:randomUUID()};const x=eventInput(b,1,1,today);assert.ok(x);assert.equal(x.requestDigest,eventInput(b,1,1,today).requestDigest);assert.notEqual(x.requestDigest,eventInput({...b,amount:201},1,1,today).requestDigest);assert.equal(eventInput({...b,cashOn:'2026-12-03'},1,1,today),null)
})
test('service transaction protects replay, stale versions, admin permissions and rolls back failed audit',async()=>{
 const {createExpenseLedgerService}=require('../services/expenseLedgerService')
 const viewer={id:7,isAdmin:true,isActive:true,sessionVersion:1};let state={o:{...base},events:[],audits:[]},tx,auditFails=false,dbUser=viewer
 const db={sequelize:{async transaction(){let copy=structuredClone(state);tx={LOCK:{UPDATE:'update'},copy,async commit(){state=copy},async rollback(){}};return tx}},User:{async findByPk(){return dbUser}},ExpenseObligation:{async findByPk(){return { ...tx.copy.o,get(){return {...tx.copy.o}},async update(values){Object.assign(tx.copy.o,values);Object.assign(this,values)}}}},ExpenseEvent:{async findOne({where}){return tx.copy.events.find(e=>e.requestKey===where.requestKey)},async findAll(){return tx.copy.events},async create(e){const row={...e,id:tx.copy.events.length+1};tx.copy.events.push(row);return row}},AuditLog:{async create(a){if(auditFails)throw Error('audit unavailable');tx.copy.audits.push(a)}}}
 const service=createExpenseLedgerService(db,()=>now),b={kind:'payment',amount:'600',cashOn:'2026-12-01',paymentMethod:'cash',reason:'實付',version:'0',requestKey:randomUUID()}
 assert.equal((await service.record(viewer,1,b)).ok,true);assert.equal((await service.record(viewer,1,b)).replayed,true);assert.equal(state.events.length,1);assert.equal((await service.record(viewer,1,{...b,amount:'500'})).code,'REQUEST_CONFLICT');assert.equal((await service.record(viewer,1,{...b,requestKey:randomUUID()})).code,'STALE')
 dbUser={...viewer,isAdmin:false};assert.equal((await service.record(viewer,1,{...b,version:'1',requestKey:randomUUID()})).code,'FORBIDDEN');dbUser=viewer
 auditFails=true;await assert.rejects(()=>service.record(viewer,1,{...b,amount:'300',version:'1',requestKey:randomUUID()}),/audit unavailable/);assert.equal(state.o.version,1);assert.equal(state.events.length,1);assert.equal(state.audits.length,1)
})
