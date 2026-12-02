// 原收款誤登才撤銷；真正退費沿用退款帳本，不恢復應收。
const { Transaction } = require('sequelize')
const { TuitionBill, TuitionBillItem, Payment, AuditLog, sequelize } = require('../models')
const { HEADER, checkIssuedSnapshot } = require('./tuitionIssuedSnapshotRules')
const { getPaidTuitionBillPayments, summarizeTuitionBillPayments } = require('./tuitionPaymentStateService')
const { getAllocationState } = require('./tuitionPaymentAllocationService')
const { getTuitionBillRefundSummary } = require('./tuitionRefundService')
const { runWriteTransaction } = require('../utils/writeTransaction')
const { isWritableVersion } = require('../utils/writeRequest')
const { MAX_TUITION_BILL_VERSION } = require('../constants/tuitionBillLimits')
const isId = n => Number.isSafeInteger(n) && n > 0

async function correctTuitionBillPayment({billId,paymentId,billVersion,actorId,reason} = {}) {
  const note = typeof reason === 'string' ? reason.trim() : ''
  if (![billId,paymentId,actorId].every(isId) || !isWritableVersion(billVersion,MAX_TUITION_BILL_VERSION) || !note || note.length > 255) return {ok:false,code:'INVALID_INPUT'}
  return runWriteTransaction(sequelize,{isolationLevel:Transaction.ISOLATION_LEVELS.READ_COMMITTED},async transaction => {
    const locked={transaction,lock:transaction.LOCK.UPDATE}
    const bill=await TuitionBill.findByPk(billId,{...locked,attributes:[...HEADER,'version']})
    if (!bill || bill.status !== 'issued') return {ok:false,code:'BILL_NOT_ISSUED'}
    if (bill.version !== billVersion) return {ok:false,code:'BILL_VERSION_CONFLICT'}
    if (await checkIssuedSnapshot(TuitionBillItem,bill,transaction) === 'mismatch') return {ok:false,code:'ISSUED_SNAPSHOT_MISMATCH'}
    const payment=await Payment.findOne({...locked,where:{id:paymentId,TuitionBillId:billId,isPaid:true,TuitionId:null,TuitionPaymentGroupId:null,correctedAt:null}})
    if (!payment) return {ok:false,code:'PAYMENT_CORRECTION_UNAVAILABLE'}
    const payments=await getPaidTuitionBillPayments([billId],transaction)
    const status=summarizeTuitionBillPayments(bill,payments)
    if (!status.ok || !payments.some(row=>row.id===paymentId&&row.amount===payment.amount)) return {ok:false,code:'PAYMENT_CORRECTION_UNAVAILABLE'}
    const items=await TuitionBillItem.findAll({attributes:['id','kind','descriptionSnapshot','amount'],where:{TuitionBillId:billId},raw:true,transaction})
    const allocation=await getAllocationState({items,payments,paymentStatus:status},transaction)
    if (!allocation.ok || !allocation.itemized) return {ok:false,code:'PAYMENT_CORRECTION_UNAVAILABLE'}
    const refund=await getTuitionBillRefundSummary(billId,{paymentStatus:status,paymentAllocation:allocation},transaction)
    if (!refund.ok || refund.refundedAmount !== 0 || refund.blockedCode) return {ok:false,code:'PAYMENT_CORRECTION_UNAVAILABLE'}
    const correctedAt=new Date()
    await payment.update({isPaid:false,correctedAt,correctedBy:actorId,correctionReason:note},{transaction})
    await bill.update({version:billVersion+1},{transaction})
    await AuditLog.create({actorId,entityType:'TuitionBill',entityId:billId,action:'update',before:{paymentId,paidAmount:status.paidAmount,remainingAmount:status.remainingAmount},
      after:{correctedPaymentId:paymentId,amount:payment.amount,correctedAt:correctedAt.toISOString(),paidAmount:status.paidAmount-payment.amount,remainingAmount:status.remainingAmount+payment.amount,version:billVersion+1},reason:note},{transaction})
    return {ok:true,paymentId,remainingAmount:status.remainingAmount+payment.amount}
  })
}
module.exports={correctTuitionBillPayment}
