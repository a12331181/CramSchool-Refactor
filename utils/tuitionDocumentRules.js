// 單據只引用有效正式帳單與已驗證金流；未知歷史分配不補造。
const {paymentMethodText}=require('./tuitionReceiptEvidence')
const { isTaipeiDateKey } = require('./date')
const { getTuitionDocumentNo } = require('./tuitionBillReference')
const money = n => Number.isSafeInteger(n) && n >= 0
const kindLabel = bill => bill.isExtraSupplement ? '額外費用補單' : bill.SupplementCourseId != null ? '課程補單' : '主帳單'
const review = () => ({ok:false,code:'REVIEW'})
const missing = () => ({ok:false,code:'NOT_FOUND'})
function buildTransactionDocument(detail, kind, id) {
  if (!detail?.ok || detail.bill?.status !== 'issued') return missing()
  if (!['payments','refunds'].includes(kind) || !Number.isSafeInteger(id) || id < 1) return missing()
  const {bill,paymentStatus,refundSummary,paymentAllocation}=detail
  if (!paymentStatus?.ok || detail.snapshotStatus==='mismatch' || !refundSummary?.ok || !paymentAllocation?.ok) return review()
  const isRefund=kind==='refunds'
  const row=(isRefund?refundSummary.rows:detail.payments).find(row=>row.id===id)
  if (!row) return missing()
  if (!isRefund && row.TuitionPaymentGroupId != null) return {ok:false,groupId:row.TuitionPaymentGroupId}
  if (!money(row.amount)||row.amount===0) return review()
  const items=isRefund?row.items:(paymentAllocation.items??[]).flatMap(item=>item.receipts??[]).filter(item=>item.paymentId===id)
  const total=items.reduce((sum,item)=>sum+item.amount,0)
  if (items.some(item=>!money(item.amount)) || (items.length&&total!==row.amount)) return review()
  const date=isRefund?row.refundedOn:row.time
  return {ok:true,title:isRefund?'退費明細':'收款明細',recordId:id,documentNo:getTuitionDocumentNo(bill),studentName:bill.studentNameSnapshot,billingMonth:bill.billingMonth,kindLabel:kindLabel(bill),amount:row.amount,date:isTaipeiDateKey(date)?date:'待核對',method:paymentMethodText(row.paymentMethod),note:row.paymentNote,recordedBy:row.recordedBy,reason:isRefund?row.reason:null,items,requiresReview:!items.length||!isTaipeiDateKey(date)||detail.snapshotStatus!=='verified',remainingAmount:paymentStatus.remainingAmount,netReceived:refundSummary.netPaidAmount}
}
function buildMonthDocument(result,billingMonth) {
  if (!result?.ok) return missing()
  const rows=result.rows.filter(row=>row.status==='issued')
  if (!rows.length) return missing()
  const {summary}=result
  if (!summary.paymentStatus?.ok || !summary.refunds?.ok || rows.some(row=>row.billingMonth!==billingMonth||!row.paymentStatus?.ok||!row.refunds?.ok)) return review()
  return {ok:true,billingMonth,studentName:rows[0].studentNameSnapshot,rows:rows.map(row=>({documentNo:getTuitionDocumentNo(row),kindLabel:kindLabel(row),totalAmount:row.totalAmount,paidAmount:row.paymentStatus.paidAmount,remainingAmount:row.paymentStatus.remainingAmount,refundedAmount:row.refunds.refundedAmount,netReceived:row.refunds.netReceivedAmount})),totalAmount:summary.issuedAmount,paidAmount:summary.paymentStatus.paidAmount,remainingAmount:summary.paymentStatus.remainingAmount,refundedAmount:summary.refunds.refundedAmount,netReceived:summary.refunds.netReceivedAmount}
}
module.exports={buildTransactionDocument,buildMonthDocument}
