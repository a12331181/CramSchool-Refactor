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
