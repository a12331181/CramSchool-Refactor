const { HEADER } = require('./tuitionIssuedSnapshotRules')
// 將同一學生的多張帳單合併收款，防止重複入帳。

const { runWriteTransaction } = require('../utils/writeTransaction')

const { Op, Transaction, UniqueConstraintError } = require('sequelize')

const { AuditLog, Payment, Student, TuitionBill, TuitionPaymentGroup, sequelize } = require('../models')

const TUITION_BILL_STATUS = require('../constants/tuitionBillStatus')
const { MIN_GROUP_BILLS, MAX_GROUP_BILLS, MAX_GROUP_NOTE_LENGTH } = require('../constants/tuitionPayment')

const { isPaymentAmount, isPaymentVersion, prepareBillPayment, saveBillPayment } = require('./tuitionPaymentService')

const { getTaipeiDate, getTaipeiMonthRange, isTaipeiDateKey } = require('../utils/date')

const { isRequestKey, digestOrderedRequest } = require('../utils/writeRequest')

const {readPaymentEvidence}=require('../utils/tuitionReceiptEvidence')
const isId = n => Number.isSafeInteger(n) && n > 0
function readGroupRequest({ studentId, billingMonth, bills, amount, paidOn, note, requestKey, actorId, method }) {
  if (
    ![studentId, actorId].every(isId) || !getTaipeiMonthRange(billingMonth) ||
    !isPaymentAmount(amount) || !isRequestKey(requestKey) ||
    !Array.isArray(bills) || bills.length > MAX_GROUP_BILLS ||
    !bills.every(bill => bill && isId(bill.id) && isPaymentVersion(bill.version)) ||
    new Set(bills.map(bill => bill.id)).size !== bills.length
  ) return { ok: false, code: 'INVALID_INPUT' }
  if (bills.length < MIN_GROUP_BILLS) return { ok: false, code: 'GROUP_BILLS_REQUIRED' }
  if (!isTaipeiDateKey(paidOn) || paidOn > getTaipeiDate()) return { ok: false, code: 'INVALID_PAYMENT_DATE' }

  if (note !== undefined && (typeof note !== 'string' || note.trim().length > MAX_GROUP_NOTE_LENGTH)) {
    return { ok: false, code: 'INVALID_GROUP_NOTE' }
  }
  const explicit = bills.some(bill => bill.amount !== undefined)
  if (explicit && (!bills.every(bill => isPaymentAmount(bill.amount)) || bills.reduce((sum,bill)=>sum+bill.amount,0) !== amount)) {
    return { ok:false, code:'GROUP_AMOUNT_MISMATCH', expectedAmount:bills.reduce((sum,bill)=>sum+(Number.isSafeInteger(bill.amount)?bill.amount:0),0) }
  }
  const evidence=method===undefined?null:readPaymentEvidence({method,note})
  if (method!==undefined&&!evidence) return {ok:false,code:'INVALID_INPUT'}
  const normalizedNote = note?.trim() ?? ''
  const sortedBills = bills.map(({ id, version, amount }) => ({ id, version, ...(explicit ? { amount } : {}) })).sort((a, b) => a.id - b.id)
  const requestDigest = digestOrderedRequest([
    studentId, billingMonth, amount, paidOn, normalizedNote, sortedBills,...(evidence?[evidence.method,actorId]:[])
  ])
  return { ok: true, note: normalizedNote, sortedBills, requestDigest, explicit, evidence }
}

function previousRequest(group, expectedDigest) {
  return group.requestDigest === expectedDigest
    ? { ok: true, created: false, paymentGroupId: group.id }
    : { ok: false, code: 'GROUP_REQUEST_CONFLICT' }
}

async function recordTuitionPaymentGroup({
  studentId, billingMonth, bills, amount, paidOn, note, requestKey, actorId, method
} = {}) {
  const request = readGroupRequest({ studentId, billingMonth, bills, amount, paidOn, note, requestKey, actorId,method })
  if (!request.ok) return request
  const { sortedBills, requestDigest, explicit } = request
  const findPrevious = transaction => TuitionPaymentGroup.findOne({
    attributes: ['id', 'requestDigest'],
    where: { requestKey },
    raw: true,
    transaction
  })

  try {
    return await runWriteTransaction(sequelize, {
      isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED
    }, async transaction => {
      const locked = { transaction, lock: transaction.LOCK.UPDATE }
      // Keep the order used by issuing and voiding bills. Single-bill payments also take the bill lock.
      const student = await Student.findByPk(studentId, { ...locked, attributes: ['id', 'name'] })
      if (!student) return { ok: false, code: 'STUDENT_NOT_FOUND' }
      const previous = await findPrevious(transaction)
      if (previous) return previousRequest(previous, requestDigest)

      const lockedBills = []
      for (const { id } of sortedBills) {
        const bill = await TuitionBill.findOne({
          ...locked,
          attributes: [...HEADER,'version'],
          where: { id, StudentId: studentId, ...(explicit ? {} : { billingMonth }), currency: 'TWD' }
        })
        if (!bill) return { ok: false, code: 'GROUP_BILLS_UNAVAILABLE' }
        lockedBills.push(bill)
      }

      const plans = []
      let expectedAmount = 0
      for (const [index, bill] of lockedBills.entries()) {
        const plan = await prepareBillPayment(bill, { billVersion: sortedBills[index].version, amount: sortedBills[index].amount }, transaction)
        if (!plan.ok) return { ...plan, billId: bill.id }
        if (!plan.changed) return { ok: false, code: 'GROUP_BILLS_UNAVAILABLE' }
        expectedAmount += plan.receivedAmount
        plans.push(plan)
      }
      if (!isPaymentAmount(expectedAmount)) return { ok: false, code: 'PAYMENT_AMOUNT_OUT_OF_RANGE' }
      if (amount !== expectedAmount) return { ok: false, code: 'GROUP_AMOUNT_MISMATCH', expectedAmount }

      const group = await TuitionPaymentGroup.create({
        StudentId: student.id,
        studentNameSnapshot: student.name?.trim() || `學生 #${student.id}`,
        billingMonth,
        explicitAllocation: explicit,
        ...(request.evidence?{paymentMethod:request.evidence.method,recordedBy:actorId}:{}),
        amount,
        paidOn,
        note: request.note,
        requestKey,
        requestDigest
      }, { transaction })

      const allocations = []
      for (const [index, bill] of lockedBills.entries()) {
        const payment = await saveBillPayment(bill, plans[index], {
          paidOn, actorId, paymentGroupId: group.id,evidence:request.evidence
        }, transaction)
        allocations.push({ billId: bill.id, paymentId: payment.paymentId, amount: payment.receivedAmount })
      }
      await AuditLog.create({
        actorId,
        entityType: 'TuitionPaymentGroup',
        entityId: group.id,
        action: 'create',
        after: { studentId, billingMonth, amount, paidOn, allocations },
        reason: '登記一筆匯款並分配至多張帳單'
      }, { transaction })

      return { ok: true, created: true, paymentGroupId: group.id }
    })
  } catch (error) {
    // The key is globally unique even if two requests lock different students.
    if (error instanceof UniqueConstraintError) {
      const previous = await findPrevious()
      if (previous) return previousRequest(previous, requestDigest)
    }
    throw error
  }
}

function getGroupPaymentRows(groupIds, transaction) {
  if (groupIds.length === 0) return []
  return Payment.findAll({
    attributes: ['id', 'TuitionPaymentGroupId', 'TuitionBillId', 'TuitionId', 'amount', 'time', 'isPaid','paymentMethod','recordedBy'],
    where: { TuitionPaymentGroupId: { [Op.in]: groupIds } },
    include: [{
      model: TuitionBill,
      attributes: ['id', 'billNo', 'StudentId', 'billingMonth', 'status', 'totalAmount', 'currency', 'SupplementCourseId','isExtraSupplement'],
      required: false
    }],
    order: [['TuitionBillId', 'ASC'], ['id', 'ASC']],
    raw: true,
    nest: true,
    transaction
  })
}

function groupPaymentAllocationsAreValid(group, payments) {
  if (payments.length < MIN_GROUP_BILLS || payments.length > MAX_GROUP_BILLS) return false
  const billIds = new Set()
  let allocated = 0
  for (const row of payments) {
    const bill = row.TuitionBill
    if (
      row.TuitionPaymentGroupId !== group.id || !isId(row.TuitionBillId) ||
      bill?.id !== row.TuitionBillId || billIds.has(bill.id) ||
      bill.StudentId !== group.StudentId || !getTaipeiMonthRange(bill.billingMonth) ||
      (!(group.explicitAllocation === true || group.explicitAllocation === 1) && bill.billingMonth !== group.billingMonth) ||
      bill.status !== TUITION_BILL_STATUS.ISSUED || bill.currency !== 'TWD' ||
      row.TuitionId !== null || (row.isPaid !== true && row.isPaid !== 1) ||
      (group.paymentMethod!=null&&(row.paymentMethod!==group.paymentMethod||row.recordedBy!==group.recordedBy)) ||
      row.time !== group.paidOn || !isId(row.amount) ||
      !Number.isSafeInteger(bill.totalAmount) || row.amount > bill.totalAmount
    ) return false
    billIds.add(bill.id)
    allocated += row.amount
  }
  return allocated === group.amount
}

async function getTuitionPaymentGroup(paymentGroupId) {
  if (!isId(paymentGroupId)) return null

  return sequelize.transaction({
    isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ,
    readOnly: true
  }, async transaction => {
    const group = await TuitionPaymentGroup.findByPk(paymentGroupId, {
      attributes: ['id', 'StudentId', 'billingMonth', 'studentNameSnapshot', 'paidOn', 'amount', 'note', 'explicitAllocation','paymentMethod','recordedBy'],
      include: [{ model: Student, attributes: ['studentNo'], required: false }],
      raw: true,
      nest: true,
      transaction
    })
    if (!group) return null
    const payments = await getGroupPaymentRows([group.id], transaction)
    const requiresReview = !getTaipeiMonthRange(group.billingMonth) ||
      !isTaipeiDateKey(group.paidOn) || group.paidOn > getTaipeiDate() ||
      !isId(group.amount) || !groupPaymentAllocationsAreValid(group, payments)

    return { group, allocations: requiresReview ? [] : payments, requiresReview }
  })
}

module.exports = {
  readGroupRequest,
  recordTuitionPaymentGroup,
  getTuitionPaymentGroup,
  getGroupPaymentRows,
  groupPaymentAllocationsAreValid
}
