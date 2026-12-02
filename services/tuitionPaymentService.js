// 核對帳單版本與待收金額，在交易內登記單筆付款。

const { runWriteTransaction } = require('../utils/writeTransaction')

const { AuditLog, Payment, TuitionBill, TuitionBillItem, sequelize } = require('../models')

const { MAX_TUITION_BILL_VERSION } = require('../constants/tuitionBillLimits')
const TUITION_BILL_STATUS = require('../constants/tuitionBillStatus')
const { MAX_PAYMENT_AMOUNT, MAX_PAYMENT_ITEMS } = require('../constants/tuitionPayment')

const { getAllocationState, createAllocations, allocatePartialPayment } = require('./tuitionPaymentAllocationService')
const { getPaidTuitionBillPayments, summarizeTuitionBillPayments } = require('./tuitionPaymentStateService')
const { HEADER, checkIssuedSnapshot } = require('./tuitionIssuedSnapshotRules')

const { getTaipeiDate, isTaipeiDateKey } = require('../utils/date')
const { singleReceiptEvidence, previousSingleReceipt } = require('../utils/tuitionReceiptEvidence')
const { isWritableVersion } = require('../utils/writeRequest')

const isPositiveInteger = n => Number.isSafeInteger(n) && n > 0
const isPaymentVersion = n => isWritableVersion(n, MAX_TUITION_BILL_VERSION)
const isPaymentAmount = n => isPositiveInteger(n) && n <= MAX_PAYMENT_AMOUNT

function canReceiveBillPayment(bill, financial) {
  return bill.status === TUITION_BILL_STATUS.ISSUED && isPaymentVersion(bill.version) &&
    financial?.paymentStatus?.ok === true && isPaymentAmount(financial.paymentStatus.remainingAmount) &&
    financial?.paymentAllocation?.ok === true
}

async function prepareBillPayment(bill, { billVersion, amount, selectedItemIds }, transaction) {
  if (bill.status !== TUITION_BILL_STATUS.ISSUED) return { ok: false, code: 'BILL_NOT_ISSUED' }
  if (!isPaymentVersion(bill.version) || (billVersion !== undefined && billVersion !== bill.version)) {
    return { ok: false, code: 'BILL_VERSION_CONFLICT' }
  }

  if (await checkIssuedSnapshot(TuitionBillItem,bill,transaction) === 'mismatch') return {ok:false,code:'ISSUED_SNAPSHOT_MISMATCH'}
  const payments = await getPaidTuitionBillPayments([bill.id], transaction)
  const paymentStatus = summarizeTuitionBillPayments(bill, payments)
  if (!paymentStatus.ok) return paymentStatus

  const { paidAmount, remainingAmount, isFullyPaid } = paymentStatus
  if (isFullyPaid) {
    return { ok: true, changed: false, billId: bill.id, paidAmount, remainingAmount }
  }
  if (remainingAmount === 0) return { ok: false, code: 'BILL_NO_PAYMENT_REQUIRED' }

  const itemized = selectedItemIds !== undefined
  if (!itemized && amount !== undefined && (!isPaymentAmount(amount) || amount > remainingAmount)) {
    return { ok: false, code: 'PAYMENT_AMOUNT_MISMATCH', remainingAmount }
  }

  const items = await TuitionBillItem.findAll({
    attributes: ['id', 'kind', 'descriptionSnapshot', 'amount'],
    where: { TuitionBillId: bill.id },
    raw: true,
    transaction
  })
  const allocation = await getAllocationState({ items, payments, paymentStatus }, transaction)
  if (!allocation.ok) return allocation
  if (itemized && !allocation.itemized) return { ok: false, code: 'PAYMENT_ITEMS_UNAVAILABLE' }

  const outstanding = (allocation.items ?? []).filter(item => item.remainingAmount > 0)
  const selected = itemized ? new Set(selectedItemIds) : null
  const targets = selected ? outstanding.filter(item => selected.has(item.itemId)) : outstanding
  if (selected && targets.length !== selected.size) return { ok: false, code: 'PAYMENT_ITEMS_CHANGED' }

  const receivedAmount = itemized ? targets.reduce((sum, item) => sum + item.remainingAmount, 0) : (amount ?? remainingAmount)
  if (!isPaymentAmount(receivedAmount) || receivedAmount > remainingAmount) {
    return { ok: false, code: 'PAYMENT_AMOUNT_OUT_OF_RANGE' }
  }
  // 舊未分配款項不可推測其分項；僅允許帳單層級繼續收款。
  const paidItems = allocation.itemized ? allocatePartialPayment(targets, receivedAmount) : []
  if (!paidItems) return { ok: false, code: 'PAYMENT_ALLOCATIONS_REQUIRE_REVIEW' }

  return { ok: true, changed: true, paidAmount, remainingAmount, receivedAmount, paidItems }
}

// Only called after the bill is locked and its collections and version have been checked in this transaction.
async function saveBillPayment(bill, plan, { paidOn, actorId, paymentGroupId, evidence }, transaction) {
  const { paidAmount, remainingAmount, receivedAmount, paidItems } = plan
  const payment = await Payment.create({
    TuitionBillId: bill.id,
    TuitionId: null,
    ...(paymentGroupId === undefined ? {} : { TuitionPaymentGroupId: paymentGroupId }),
    ...(evidence ? {paymentMethod:evidence.method,paymentNote:evidence.note,recordedBy:actorId,...(paymentGroupId===undefined?{requestKey:evidence.requestKey,requestDigest:evidence.requestDigest}:{})}:{}),
    amount: receivedAmount,
    isPaid: true,
    time: paidOn
  }, { transaction })
  await createAllocations(payment.id, paidItems, transaction)
  await bill.update({ version: bill.version + 1 }, { transaction })

  const updatedPaidAmount = paidAmount + receivedAmount
  const updatedRemainingAmount = remainingAmount - receivedAmount
  await AuditLog.create({
    actorId,
    entityType: 'TuitionBill',
    entityId: bill.id,
    action: 'update',
    before: { paidAmount, remainingAmount },
    after: {
      paymentId: payment.id,
      ...(paymentGroupId === undefined ? {} : { paymentGroupId }),
      receivedAmount,
      paidAmount: updatedPaidAmount,
      remainingAmount: updatedRemainingAmount,
      ...(paidItems.length > 0 ? { allocatedItemCount: paidItems.length } : {}),
      paidOn,
      ...(evidence ? {paymentMethod:evidence.method,paymentNote:evidence.note}:{}),
      recordedAt: new Date().toISOString()
    },
    reason: paymentGroupId === undefined ? '登記帳單收款' : '合併收款分配至帳單'
  }, { transaction })

  return {
    ok: true,
    changed: true,
    billId: bill.id,
    paymentId: payment.id,
    receivedAmount,
    paidOn,
    paidAmount: updatedPaidAmount,
    remainingAmount: updatedRemainingAmount
  }
}

async function recordTuitionBillPayment({ billId, billVersion, amount, selectedItemIds, paidOn, actorId, method, note, requestKey } = {}) {
  const itemized = selectedItemIds !== undefined
  if (
    ![billId, actorId].every(isPositiveInteger) ||
    !isPaymentVersion(billVersion) ||
    (!itemized && !isPaymentAmount(amount))
  ) return { ok: false, code: 'INVALID_INPUT' }

  if (itemized) {
    if (
      !Array.isArray(selectedItemIds) || selectedItemIds.length > MAX_PAYMENT_ITEMS ||
      !selectedItemIds.every(isPositiveInteger) || new Set(selectedItemIds).size !== selectedItemIds.length
    ) return { ok: false, code: 'INVALID_INPUT' }
    if (selectedItemIds.length === 0) return { ok: false, code: 'PAYMENT_ITEMS_REQUIRED' }
  }

  const today = getTaipeiDate()
  const receivedOn = paidOn === undefined ? today : paidOn
  if (!isTaipeiDateKey(receivedOn) || receivedOn > today) {
    return { ok: false, code: 'INVALID_PAYMENT_DATE' }
  }

  const evidence=singleReceiptEvidence({billId,billVersion,actorId,paidOn:receivedOn,amount:itemized?undefined:amount,selectedItemIds,method,note,requestKey})
  if (!evidence) return {ok:false,code:'INVALID_INPUT'}
  const findPrevious=transaction=>Payment.findOne({attributes:['id','TuitionBillId','requestDigest','isPaid','amount'],where:{requestKey},raw:true,transaction})
  try { return await runWriteTransaction(sequelize, {isolationLevel:'READ COMMITTED'}, async transaction => {
    const bill = await TuitionBill.findByPk(billId, {
      attributes: [...HEADER,'version'],
      transaction,
      lock: transaction.LOCK.UPDATE
    })
    if (!bill) return { ok: false, code: 'BILL_NOT_FOUND' }

    const previous=await findPrevious(transaction)
    if (previous) return previousSingleReceipt(previous,billId,evidence.requestDigest)
    const plan = await prepareBillPayment(bill, { billVersion, amount, selectedItemIds }, transaction)
    if (!plan.ok || !plan.changed) return plan
    return saveBillPayment(bill, plan, { actorId, paidOn: receivedOn,evidence }, transaction)
  }) } catch(error) {
    // 跨帳單同一 UUID 以唯一鍵兜底；未確認 commit 結果不重試。
    if (error?.name==='SequelizeUniqueConstraintError') {
      const previous=await findPrevious()
      if (previous) return previousSingleReceipt(previous,billId,evidence.requestDigest)
    }
    throw error
  }
}

module.exports = {
  isPaymentVersion,
  isPaymentAmount,
  canReceiveBillPayment,
  prepareBillPayment,
  saveBillPayment,
  recordTuitionBillPayment
}
