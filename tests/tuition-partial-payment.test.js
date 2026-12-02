const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
function loadService(name, mocks) {
  const file = require.resolve(`../services/${name}`), original = Module._load
  delete require.cache[file]
  Module._load = function(request, parent, ...rest) {
    if (parent?.filename === file && Object.hasOwn(mocks, request)) return mocks[request]
    return original.call(this, request, parent, ...rest)
  }
  try { return require(file) } finally { Module._load = original; delete require.cache[file] }
}
const items = [{id:1,kind:'course_fee',amount:800,descriptionSnapshot:'數學'},{id:2,kind:'extra_fee',amount:200,descriptionSnapshot:'教材'}]
const allocationService = loadService('tuitionPaymentAllocationService', {sequelize:{Op:{}},'../models':{}})
const { summarizeAllocationState, allocatePartialPayment } = allocationService
const input = (payments, paid) => ({items,payments,paymentStatus:{totalAmount:1000,remainingAmount:1000-paid}})
const row = (id,PaymentId,TuitionBillItemId,amount) => ({id,PaymentId,TuitionBillItemId,amount})
test('arbitrary receipts allocate deterministically without changing earlier allocations',()=>{
  let state=summarizeAllocationState(input([],0),[])
  assert.deepEqual(allocatePartialPayment(state.items,350),[{itemId:1,amount:350}])
  const a=row(1,1,1,350)
  state=summarizeAllocationState(input([{id:1,amount:350}],350),[a])
  assert.deepEqual(state.items.map(x=>x.remainingAmount),[450,200])
  assert.deepEqual(allocatePartialPayment(state.items,500),[{itemId:1,amount:450},{itemId:2,amount:50}])
  state=summarizeAllocationState(input([{id:1,amount:350},{id:2,amount:500}],850),[a,row(2,2,1,450),row(3,2,2,50)])
  assert.equal(state.ok,true);assert.deepEqual(state.items.map(x=>x.paidAmount),[800,50]);assert.equal(state.items[0].receipts.length,2)
  assert.equal(allocatePartialPayment(state.items,151),null)
  assert.deepEqual(allocatePartialPayment(state.items,150),[{itemId:2,amount:150}])
})
test('duplicate receipt-item, foreign link, over-allocation and unbalanced receipts require review',()=>{
  for(const allocations of [[row(1,1,1,900)],[row(1,1,1,450),row(2,1,1,450)],[row(1,2,1,900)],[row(1,1,1,100)]]) {
    assert.equal(summarizeAllocationState(input([{id:1,amount:900}],900),allocations).ok,false)
  }
  assert.equal(summarizeAllocationState(input([{id:1,amount:350}],350),[]).reason,'LEGACY_UNALLOCATED_PAYMENT')
})
test('bill plan supports partial payment, selected remainder and stale versions',async()=>{
  const tx={}, bill={id:5,status:'issued',version:1,totalAmount:1000}
  const payments=[{id:1,amount:350,TuitionId:null}]
  const service=loadService('tuitionPaymentService',{
    '../models':{TuitionBillItem:{findAll:async()=>items}},
    './tuitionPaymentAllocationService':{...allocationService,getAllocationState:async()=>summarizeAllocationState(input(payments,350),[row(1,1,1,350)])},
    './tuitionPaymentStateService':{getPaidTuitionBillPayments:async()=>payments,summarizeTuitionBillPayments:()=>({ok:true,paidAmount:350,remainingAmount:650,isFullyPaid:false})},
    './tuitionIssuedSnapshotRules':{checkIssuedSnapshot:async()=> 'verified'}
  })
  const plan=await service.prepareBillPayment(bill,{billVersion:1,amount:500},tx)
  assert.deepEqual(plan.paidItems,[{itemId:1,amount:450},{itemId:2,amount:50}]);assert.equal(plan.receivedAmount,500)
  assert.equal((await service.prepareBillPayment(bill,{billVersion:1,selectedItemIds:[1]},tx)).receivedAmount,450)
  assert.equal((await service.prepareBillPayment(bill,{billVersion:0,amount:500},tx)).code,'BILL_VERSION_CONFLICT')
  assert.equal((await service.prepareBillPayment(bill,{billVersion:1,amount:651},tx)).code,'PAYMENT_AMOUNT_MISMATCH')
})
const groupService = loadService('tuitionPaymentGroupService',{
  sequelize:{Op:{},Transaction:{},UniqueConstraintError:class extends Error{}},'../models':{},
  './tuitionPaymentService':{isPaymentAmount:n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647,isPaymentVersion:n=>Number.isSafeInteger(n)&&n>=0}
})
test('explicit cross-month allocations bind each amount and version to the request digest',()=>{
  const request={studentId:1,actorId:2,billingMonth:'2026-11',amount:500,paidOn:'2026-11-01',requestKey:'123e4567-e89b-42d3-a456-426614174000',bills:[{id:8,version:1,amount:300},{id:4,version:0,amount:200}]}
  const a=groupService.readGroupRequest(request);assert.equal(a.ok,true);assert.equal(a.explicit,true)
  assert.deepEqual(a.sortedBills.map(b=>b.id),[4,8])
  assert.equal(groupService.readGroupRequest({...request,bills:[...request.bills].reverse()}).requestDigest,a.requestDigest)
  assert.notEqual(groupService.readGroupRequest({...request,bills:[{id:8,version:1,amount:200},{id:4,version:0,amount:300}]}).requestDigest,a.requestDigest)
  assert.equal(groupService.readGroupRequest({...request,amount:501}).code,'GROUP_AMOUNT_MISMATCH')
  assert.equal(groupService.readGroupRequest({...request,bills:[{id:8,version:1,amount:500},{id:4,version:0}]}).ok,false)
})
test('group reconciliation retains legacy same-month restriction, counts one receipt and rejects cross-student links',()=>{
  const group={id:9,StudentId:1,billingMonth:'2026-11',paidOn:'2026-11-01',amount:500,explicitAllocation:true}
  const row=(id,billingMonth,amount)=>({TuitionPaymentGroupId:9,TuitionBillId:id,TuitionId:null,isPaid:true,time:group.paidOn,amount,TuitionBill:{id,StudentId:1,billingMonth,status:'issued',currency:'TWD',totalAmount:1000}})
  const rows=[row(3,'2026-10',200),row(4,'2026-11',300)]
  assert.equal(groupService.groupPaymentAllocationsAreValid(group,rows),true)
  assert.equal(groupService.groupPaymentAllocationsAreValid({...group,explicitAllocation:false},rows),false)
  assert.equal(groupService.groupPaymentAllocationsAreValid(group,[rows[0],{...rows[1],TuitionBill:{...rows[1].TuitionBill,StudentId:2}}]),false)
  assert.equal(groupService.groupPaymentAllocationsAreValid(group,[rows[0],{...rows[1],amount:301}]),false)
})
test('correction leaves historic allocation but restores outstanding; unproven or wrong-bill void is not silently ignored',()=>{
  const old=row(1,1,1,350)
  const corrected={...old,Payment:{isPaid:false,correctedAt:new Date(),correctedBy:3,correctionReason:'誤登',TuitionId:null,TuitionPaymentGroupId:null,TuitionBillId:5}}
  const data=input([],0);data.paymentStatus.billId=5
  assert.deepEqual(summarizeAllocationState(data,[corrected]).items.map(x=>x.remainingAmount),[800,200])
  assert.equal(summarizeAllocationState(data,[{...corrected,Payment:{...corrected.Payment,TuitionBillId:6}}]).ok,false)
  assert.equal(summarizeAllocationState(data,[{...corrected,Payment:{...corrected.Payment,correctedAt:null}}]).ok,false)
})
function correctionFixture({refund=0,blockedCode=null,grouped=false,hash='verified',auditFailure=false}={}) {
  const tx={LOCK:{UPDATE:'UPDATE'}}, bill={id:5,status:'issued',version:2,totalAmount:1000}, receipt={id:1,amount:350,isPaid:true}, audit=[]
  bill.update=async(v,o)=>{assert.equal(o.transaction,tx);Object.assign(bill,v)}
  receipt.update=async(v,o)=>{assert.equal(o.transaction,tx);Object.assign(receipt,v)}
  const service=loadService('tuitionPaymentCorrectionService',{
    sequelize:{Transaction:{ISOLATION_LEVELS:{READ_COMMITTED:'READ COMMITTED'}}},
    '../models':{TuitionBill:{findByPk:async(id,o)=>{assert.equal(o.lock,'UPDATE');return bill}},TuitionBillItem:{findAll:async()=>items},Payment:{findOne:async q=>{assert.equal(q.where.TuitionPaymentGroupId,null);return grouped||!receipt.isPaid?null:receipt}},AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);if(auditFailure)throw Error('audit failed');audit.push(v)}}},
    './tuitionIssuedSnapshotRules':{HEADER:[],checkIssuedSnapshot:async()=>hash},
    './tuitionPaymentStateService':{getPaidTuitionBillPayments:async()=>[receipt],summarizeTuitionBillPayments:()=>({ok:true,paidAmount:350,remainingAmount:650})},
    './tuitionPaymentAllocationService':{getAllocationState:async()=>({ok:true,itemized:true})},
    './tuitionRefundService':{getTuitionBillRefundSummary:async()=>({ok:true,refundedAmount:refund,blockedCode})},
    '../utils/writeTransaction':{runWriteTransaction:async(db,o,work)=>{const oldBill={...bill},oldReceipt={...receipt};try{return await work(tx)}catch(e){for(const key of Object.keys(receipt))if(!(key in oldReceipt))delete receipt[key];Object.assign(receipt,oldReceipt);Object.assign(bill,oldBill);throw e}}}
  })
  return {bill,receipt,audit,correct:()=>service.correctTuitionBillPayment({billId:5,paymentId:1,billVersion:2,actorId:3,reason:'原未收到款項'})}
}
test('mistaken single receipt correction restores debt without creating refund; replay and dependencies block',async()=>{
  const f=correctionFixture();assert.equal((await f.correct()).remainingAmount,1000);assert.equal(f.receipt.isPaid,false);assert.equal(f.bill.version,3);assert.equal(f.audit[0].after.correctedPaymentId,1)
  assert.equal((await f.correct()).code,'BILL_VERSION_CONFLICT')
  for(const options of [{refund:1},{blockedCode:'REFUND_HAS_LEAVE_CREDIT'},{grouped:true},{hash:'mismatch'}]){const g=correctionFixture(options);assert.equal((await g.correct()).ok,false);assert.equal(g.receipt.isPaid,true);assert.equal(g.bill.version,2)}
  const g=correctionFixture({auditFailure:true});await assert.rejects(g.correct(),/audit failed/);assert.equal(g.receipt.isPaid,true);assert.equal(g.bill.version,2)
})
test('refund of partially paid bill is limited by actually received amount and keeps original debt',async()=>{
  const tx={LOCK:{UPDATE:'UPDATE'}},bill={id:5,status:'issued',version:2,totalAmount:1000}, refunds=[], lines=[]
  bill.update=async(v)=>Object.assign(bill,v)
  const paymentStatus={ok:true,paidAmount:350,remainingAmount:650,isFullyPaid:false,lastPaidOn:'2026-11-01'}
  const service=loadService('tuitionRefundService',{
    sequelize:{Op:{ne:Symbol('ne'),and:Symbol('and')},Transaction:{ISOLATION_LEVELS:{READ_COMMITTED:'READ COMMITTED'}},json:()=>({})},
    '../models':{TuitionBill:{findByPk:async()=>bill},TuitionBillItem:{findAll:async()=>items,findOne:async()=>null},TuitionBillRefund:{create:async(v)=>{refunds.push(v);return{id:1}}},TuitionBillRefundAllocation:{bulkCreate:async(v)=>lines.push(...v)},AuditLog:{create:async()=>{}}},
    './tuitionPaymentAllocationService':{getAllocationState:async()=>({ok:true,itemized:true})},
    './tuitionPaymentStateService':{getPaidTuitionBillPayments:async()=>[],summarizeTuitionBillPayments:()=>paymentStatus},
    './tuitionRefundLedgerService':{getRefundLedger:async()=>({ok:true,netPaidAmount:350,refundedAmount:0,hasUnassignedRefunds:false,items:[{allocationId:1,itemId:1,remainingAmount:350}]})},
    './tuitionIssuedSnapshotRules':{checkIssuedSnapshot:async()=> 'verified'},'../utils/writeTransaction':{runWriteTransaction:async(db,o,fn)=>fn(tx)}
  })
  const req={billId:5,billVersion:2,actorId:3,refundedOn:'2026-11-01',reason:'退回部分款項'}
  assert.equal((await service.recordTuitionBillRefund({...req,amount:351})).code,'REFUND_EXCEEDS_PAID_AMOUNT')
  assert.equal((await service.recordTuitionBillRefund({...req,amount:150})).ok,true);assert.equal(refunds[0].amount,150);assert.equal(lines[0].amount,150)
  assert.equal(bill.totalAmount,1000);assert.equal(paymentStatus.remainingAmount,650);assert.equal(bill.version,3)
})

test('single receipt request evidence binds actor, amount, method and sorted selected items; replay does not duplicate',async()=>{
  const tx={LOCK:{UPDATE:'UPDATE'}}, bill={id:5,status:'issued',version:0,totalAmount:1000}, payments=[], allocations=[]
  bill.update=async(v)=>Object.assign(bill,v)
  const svc=loadService('tuitionPaymentService',{
    '../models':{TuitionBill:{findByPk:async()=>bill},TuitionBillItem:{findAll:async()=>items},Payment:{findOne:async q=>payments.find(p=>p.requestKey===q.where.requestKey),create:async v=>{const p={...v,id:1};payments.push(p);return p}},AuditLog:{create:async()=>{}}},
    './tuitionPaymentAllocationService':{...allocationService,getAllocationState:async()=>summarizeAllocationState(input([],0),[]),createAllocations:async(id,rows)=>allocations.push(...rows)},
    './tuitionPaymentStateService':{getPaidTuitionBillPayments:async()=>[],summarizeTuitionBillPayments:()=>({ok:true,paidAmount:0,remainingAmount:1000,isFullyPaid:false})},
    './tuitionIssuedSnapshotRules':{HEADER:[],checkIssuedSnapshot:async()=> 'verified'},'../utils/writeTransaction':{runWriteTransaction:async(db,o,fn)=>fn(tx)}
  })
  const req={billId:5,billVersion:0,actorId:3,amount:350,paidOn:'2026-11-01',method:'transfer',note:' 末五碼 ',requestKey:'123e4567-e89b-42d3-a456-426614174000'}
  assert.equal((await svc.recordTuitionBillPayment({...req,method:['cash']})).ok,false)
  assert.equal((await svc.recordTuitionBillPayment(req)).receivedAmount,350)
  assert.equal(payments[0].paymentMethod,'transfer');assert.equal(payments[0].paymentNote,'末五碼');assert.equal(payments[0].recordedBy,3)
  assert.equal((await svc.recordTuitionBillPayment(req)).replayed,true);assert.equal(payments.length,1);assert.equal(bill.version,1);assert.equal(allocations.length,1)
  for(const changed of [{method:'cash'},{amount:351},{actorId:4},{note:'changed'}])assert.equal((await svc.recordTuitionBillPayment({...req,...changed})).code,'PAYMENT_REQUEST_CONFLICT')
  payments[0].isPaid=false;assert.equal((await svc.recordTuitionBillPayment(req)).code,'PAYMENT_ALREADY_CORRECTED')
  const {singleReceiptEvidence,paymentMethodText}=require('../utils/tuitionReceiptEvidence')
  assert.equal(singleReceiptEvidence({...req,selectedItemIds:[2,1]}).requestDigest,singleReceiptEvidence({...req,selectedItemIds:[1,2]}).requestDigest)
  assert.equal(paymentMethodText(null),'未記錄／待核對')
})
test('new group evidence is included in digest; legacy requests keep their former format',()=>{
  const request={studentId:1,actorId:2,billingMonth:'2026-11',amount:500,paidOn:'2026-11-01',requestKey:'123e4567-e89b-42d3-a456-426614174000',bills:[{id:8,version:1,amount:300},{id:4,version:0,amount:200}]}
  const legacy=groupService.readGroupRequest(request)
  const modern=groupService.readGroupRequest({...request,method:'transfer'})
  assert.equal(modern.ok,true);assert.notEqual(modern.requestDigest,legacy.requestDigest)
  assert.notEqual(groupService.readGroupRequest({...request,method:'cash'}).requestDigest,modern.requestDigest)
  assert.equal(groupService.readGroupRequest({...request,method:'bad'}).ok,false)
})
