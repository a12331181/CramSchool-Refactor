// 由已登記的付款彙算帳單實收與剩餘金額。

const { Op } = require('sequelize')

const { Payment, TuitionBill, TuitionBillItem } = require('../models')

const TUITION_BILL_STATUS = require('../constants/tuitionBillStatus')

const { isTaipeiDateKey } = require('../utils/date')
const { HEADER, ITEMS, inspectIssuedSnapshot } = require('./tuitionIssuedSnapshotRules')

function getTuitionBillPaymentState(paymentStatus) {
  if (!paymentStatus?.ok) return 'payment_review'
  if (paymentStatus.totalAmount === 0) return 'no_payment'
  if (paymentStatus.isFullyPaid) return 'paid'
  return paymentStatus.paidAmount > 0 ? 'partial' : 'unpaid'
}

async function getTuitionBillPaymentStatus(billId, transaction) {
  if (!Number.isSafeInteger(billId) || billId < 1) {
    return { ok: false, code: 'INVALID_BILL_ID' }
  }

  const bill = await TuitionBill.findByPk(billId, {
    attributes: ['id', 'status', 'totalAmount'],
    raw: true,
    transaction
  })

  if (!bill) return { ok: false, code: 'BILL_NOT_FOUND' }
  if (bill.status !== TUITION_BILL_STATUS.ISSUED) return { ok: false, code: 'BILL_NOT_ISSUED' }

  const statuses = await getIssuedTuitionBillPaymentStatuses([bill], transaction)
  return statuses.get(bill.id)
}

function getPaidTuitionBillPayments(billIds, transaction) {
  return Payment.findAll({
    attributes: ['id', 'TuitionBillId', 'TuitionId', 'TuitionPaymentGroupId', 'amount', 'time','paymentMethod','paymentNote','recordedBy'],
    where: { TuitionBillId: { [Op.in]: billIds }, isPaid: true },
    raw: true,
    transaction
  })
}

async function getIssuedTuitionBillPaymentData(bills, transaction) {
  const issuedBills = bills.filter(bill => bill.status === TUITION_BILL_STATUS.ISSUED)
  if (issuedBills.length === 0) return new Map()

  const billIds = issuedBills.map(bill => bill.id)
  const headers = await TuitionBill.findAll({ attributes:HEADER, where:{id:{[Op.in]:billIds}},raw:true,transaction })
  const headerById = new Map(headers.map(row=>[row.id,row]))
  const hashedIds = headers.filter(row=>row.issuedSnapshotHash != null).map(row=>row.id)
  const lines = hashedIds.length ? await TuitionBillItem.findAll({attributes:ITEMS,where:{TuitionBillId:{[Op.in]:hashedIds}},raw:true,transaction}) : []
  const linesByBill = new Map(hashedIds.map(id=>[id,[]]))
  for (const line of lines) linesByBill.get(line.TuitionBillId)?.push(line)
  const paymentsByBillId = new Map(billIds.map(id => [id, []]))
  const payments = await getPaidTuitionBillPayments(billIds, transaction)

  for (const payment of payments) {
    paymentsByBillId.get(payment.TuitionBillId).push(payment)
  }

  return new Map(issuedBills.map(bill => {
    const payments = paymentsByBillId.get(bill.id)
    const header = headerById.get(bill.id)
    const snapshotStatus = header && header.status === TUITION_BILL_STATUS.ISSUED && header.totalAmount === bill.totalAmount
      ? inspectIssuedSnapshot(header,linesByBill.get(bill.id) ?? []) : 'mismatch'
    const paymentStatus = snapshotStatus === 'mismatch' ? {ok:false,code:'ISSUED_SNAPSHOT_MISMATCH'} : summarizeTuitionBillPayments(bill,payments)
    return [bill.id, { payments, paymentStatus, snapshotStatus }]
  }))
}

async function getIssuedTuitionBillPaymentStatuses(bills, transaction) {
  const data = await getIssuedTuitionBillPaymentData(bills, transaction)
  return new Map([...data].map(([billId, { paymentStatus }]) => [billId, paymentStatus]))
}

function getLastPaidOn(payments) {
  let lastPaidOn = null
  for (const { time } of payments) {
    if (!isTaipeiDateKey(time)) return null
    if (!lastPaidOn || time > lastPaidOn) lastPaidOn = time
  }
  return lastPaidOn
}

function summarizeTuitionBillPayments(bill, payments) {
  const { totalAmount } = bill
  if (!Number.isSafeInteger(totalAmount) || totalAmount < 0) {
    return { ok: false, code: 'INVALID_BILL_AMOUNT' }
  }

  let paidAmount = 0

  for (const payment of payments) {
    if (payment.TuitionId !== null) {
      return { ok: false, code: 'PAYMENT_LINK_CONFLICT' }
    }

    if (!Number.isSafeInteger(payment.amount) || payment.amount <= 0) {
      return { ok: false, code: 'INVALID_PAYMENT_AMOUNT' }
    }

    paidAmount += payment.amount
    if (!Number.isSafeInteger(paidAmount)) {
      return { ok: false, code: 'INVALID_PAYMENT_AMOUNT' }
    }
  }

  if (paidAmount > totalAmount) {
    return { ok: false, code: 'PAYMENT_TOTAL_EXCEEDS_BILL', totalAmount, paidAmount }
  }

  return {
    ok: true,
    billId: bill.id,
    totalAmount,
    paidAmount,
    remainingAmount: totalAmount - paidAmount,
    isFullyPaid: totalAmount > 0 && paidAmount === totalAmount,
    lastPaidOn: getLastPaidOn(payments)
  }
}

module.exports = {
  getTuitionBillPaymentState,
  getTuitionBillPaymentStatus,
  getPaidTuitionBillPayments,
  getIssuedTuitionBillPaymentData,
  getIssuedTuitionBillPaymentStatuses,
  getLastPaidOn,
  summarizeTuitionBillPayments
}
