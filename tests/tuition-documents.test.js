const test=require('node:test')
const assert=require('node:assert/strict')
const {buildTransactionDocument,buildMonthDocument}=require('../utils/tuitionDocumentRules')
const {buildTuitionPaymentNotice}=require('../utils/tuitionPaymentNotice')
const bill={id:1,status:'issued',billNo:'B20260000001',billingMonth:'2026-12',studentNameSnapshot:'學生',totalAmount:1000,items:[{descriptionSnapshot:'教材',quantity:1,unitPrice:1000,amount:1000}]}
const paymentStatus={ok:true,totalAmount:1000,paidAmount:600,remainingAmount:400,isFullyPaid:false}
const payment={id:2,time:'2026-12-01',amount:600}
const refund={id:3,amount:100,refundedOn:'2026-12-02',reason:'退費',items:[{amount:100,description:'教材'}]}
const refundSummary={ok:true,rows:[refund],refundedAmount:100,netPaidAmount:500}
const detail={ok:true,bill,paymentStatus,refundSummary,payments:[payment],paymentAllocation:{ok:true,itemized:true,items:[{receipts:[{paymentId:2,description:'教材',amount:600}]}]},snapshotStatus:'verified'}
test('receipt and refund documents retain actual amount and current outstanding, not a second cash entry',()=>{
  assert.equal(buildTransactionDocument(detail,'payments',2).amount,600)
  const r=buildTransactionDocument(detail,'refunds',3);assert.equal(r.amount,100);assert.equal(r.remainingAmount,400);assert.equal(r.netReceived,500)
  assert.equal(buildTransactionDocument({...detail,payments:[{...payment,TuitionPaymentGroupId:4}]},'payments',2).groupId,4)
  assert.equal(buildTransactionDocument({...detail,payments:[]},'payments',2).ok,false)
  assert.equal(buildTransactionDocument({...detail,snapshotStatus:'mismatch'},'payments',2).code,'REVIEW')
  assert.equal(buildTransactionDocument({...detail,paymentAllocation:{ok:true,items:[]}},'payments',2).requiresReview,true)
})
test('month document excludes draft and void, refuses invalid ledgers, and payment notice preserves partial refund outstanding',()=>{
  const refunds={ok:true,refundedAmount:100,netReceivedAmount:500}
  const result={ok:true,rows:[{...bill,paymentStatus,refunds},{status:'draft'},{status:'void'}],summary:{issuedAmount:1000,paymentStatus,refunds}}
  assert.equal(buildMonthDocument(result,'2026-12').rows.length,1)
  assert.equal(buildMonthDocument(result,'2026-12').remainingAmount,400)
  assert.equal(buildMonthDocument({...result,summary:{...result.summary,refunds:{ok:false}}},'2026-12').code,'REVIEW')
  const notice=buildTuitionPaymentNotice(bill,paymentStatus,refundSummary)
  assert.match(notice.text,/累計已退/);assert.match(notice.text,/尚需繳費：NT\$ 400/);assert.doesNotMatch(notice.text,/已結清/)
})
