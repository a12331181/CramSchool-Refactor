// 建立與核發學費帳單，在交易內處理草稿明細及請假折抵。

const { isDeepStrictEqual } = require('node:util')

const { Op, Transaction, UniqueConstraintError, ValidationError } = require('sequelize')

const { Attend, Calendar, Course, Student, ExtraFee, TuitionBill, TuitionBillItem, SalaryTuitionPlan, TuitionCourseClaim, TuitionLeaveReview, MakeupLesson, Payment, AuditLog, User, sequelize } = require('../models')

const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { canReleaseLeaveCredits, hasDependentLeaveCredits } = require('./leaveCreditProtection')
const { MAX_EXTRA_FEE_QUANTITY, MAX_EXTRA_FEE_PRICE, MAX_EXTRA_FEE_BILL_AMOUNT } = require('../constants/extraFeeLimits')
const TUITION_BILL_ITEM_KIND = require('../constants/tuitionBillItemKind')
const {
  MAX_TUITION_BILL_VERSION,
  MAX_TUITION_BILL_ITEM_AMOUNT,
  TUITION_BILL_HISTORY_LIMIT
} = require('../constants/tuitionBillLimits')
const TUITION_BILL_STATUS = require('../constants/tuitionBillStatus')
const { DRAFT_ADJUSTMENT_REMOVAL_REASONS, DRAFT_NON_BLOCKING_REVIEW_CODES } = require('../constants/tuitionDraftReview')

const { allocateTuitionDocumentNo, ReferenceNumberExhaustedError } = require('./referenceNumberService')
const { getIssuedCourseFees, excludeIssuedCourseFees } = require('./tuitionCourseChargeService')
const { buildCourseClaims } = require('./tuitionChargeRules')
const { ITEMS, validateDraftForIssue, computeIssuedSnapshotHash, inspectIssuedSnapshot, checkIssuedSnapshot } = require('./tuitionIssuedSnapshotRules')
class CourseClaimConflict extends Error {}
const paymentAllocationService = require('./tuitionPaymentAllocationService')
const {issuedPlans}=require('./salaryTuitionAllocationRules')
const { getTuitionBillPaymentStatus, getPaidTuitionBillPayments, summarizeTuitionBillPayments } = require('./tuitionPaymentStateService')
const { getStudentTuitionPreview } = require('./tuitionPricingService')
const { getTuitionBillRefundSummary, hasTuitionBillRefund } = require('./tuitionRefundService')
const { readTuitionSnapshot, getStudentTuitionBillsForMonth } = require('./tuitionReportService')
const { createMonthlyTuitionReader } = require('./tuitionMonthService')
const { buildDraftCourseFeeItems, readTuitionBillDiscount, hasMatchingDraftCourseFees } = require('./tuitionDraftRules')

const { getTaipeiMonthRange } = require('../utils/date')
const { createTuitionLeaveService, previousMonthWindow } = require('./tuitionLeaveService')
const { getPreviousMonthLeaveReviews, recordPreviousMonthLeaveReview, findPreviousMonthLeaveBillSource,
  addLeaveCreditToDraft, getDraftLeaveCreditOptions } = createTuitionLeaveService({
  Attend, Calendar, Course, Student, TuitionBill, TuitionBillItem, TuitionLeaveReview, MakeupLesson, sequelize
}, { Op, UniqueConstraintError, ValidationError, getTuitionBillPaymentStatus, hasTuitionBillRefund })

const getMonthlyTuitionWorkflow = createMonthlyTuitionReader({
  readTuitionSnapshot, getStudentTuitionPreview, getStudentTuitionBillsForMonth,
  getIssuedCourseFees, getPreviousMonthLeaveReviews
})

async function getSupplementalTuitionOptions({ studentId, billingMonth }) {
  const month = await getMonthlyTuitionWorkflow({ studentId, billingMonth })
  if (!month.adjusted.ok) return month.adjusted
  if (!month.billsResult.ok) return month.billsResult
  return month.supplement ?? { ok: true, options: [], requiresReview: false }
}

async function getDraftPricing({ studentId, billingMonth, courseId }, transaction) {
  const preview = await getStudentTuitionPreview({ studentId, billingMonth, courseId }, transaction)
  if (!preview.ok) return preview
  const issuedFees = await getIssuedCourseFees({ studentId, billingMonth }, transaction)
  const adjusted = excludeIssuedCourseFees(preview, issuedFees)
  if (!adjusted.ok) return adjusted

  if (courseId !== undefined) {
    adjusted.courses = adjusted.courses.filter(entry => entry.quantity > 0)
  }
  if (adjusted.courses.length === 0 &&
      !adjusted.reviewItems.some(item => !DRAFT_NON_BLOCKING_REVIEW_CODES.has(item.code))) {
    return { ok: false, code: 'NO_UNBILLED_COURSE_FEES' }
  }
  return adjusted
}

function findIssuedBillForMonth(studentId, billingMonth, transaction) {
  return TuitionBill.findOne({
    attributes: ['id'],
    where: { StudentId: studentId, billingMonth, status: TUITION_BILL_STATUS.ISSUED, isExtraSupplement:false },
    raw: true,
    transaction
  })
}

async function createTuitionBillDraft({ studentId, billingMonth, actorId } = {}) {
  if (!Number.isSafeInteger(actorId) || actorId < 1) return { ok: false, code: 'INVALID_INPUT' }
  return createScopedBillDraft({ studentId, billingMonth, actorId })
}

async function createSupplementalTuitionBillDraft({ studentId, billingMonth, courseId, actorId } = {}) {
  if (![courseId, actorId].every(id => Number.isSafeInteger(id) && id > 0)) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  return createScopedBillDraft({ studentId, billingMonth, courseId, actorId })
}

async function createExtraTuitionBillDraft({ studentId, billingMonth, actorId } = {}) {
  if (!Number.isSafeInteger(actorId) || actorId < 1) return {ok:false,code:'INVALID_INPUT'}
  return createScopedBillDraft({ studentId,billingMonth,actorId,extraOnly:true })
}

async function createScopedBillDraft({ studentId, billingMonth, courseId, actorId, extraOnly = false }) {
  if (!Number.isSafeInteger(studentId) || studentId < 1) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
  if (!getTaipeiMonthRange(billingMonth)) {
    return { ok: false, code: 'INVALID_BILLING_MONTH' }
  }

  const supplemental = courseId !== undefined || extraOnly
  const where = {
    StudentId: studentId,
    billingMonth,
    SupplementCourseId: courseId ?? null,
    isExtraSupplement: extraOnly,
    status: supplemental ? TUITION_BILL_STATUS.DRAFT
      : { [Op.in]: [TUITION_BILL_STATUS.DRAFT, TUITION_BILL_STATUS.ISSUED] }
  }

  const findActiveBill = (options = {}) => TuitionBill.findOne({
    attributes: ['id', 'draftNo', 'billNo', 'status', 'totalAmount'],
    where,
    raw: true,
    ...options
  })

  try {
    return await sequelize.transaction({
      isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED
    }, async transaction => {
      await lockScheduleWrites(sequelize, transaction)
      // All draft creation, issuance and voiding for one student serialize here.
      const locked = { transaction, lock: transaction.LOCK.UPDATE }
      const student = await Student.findByPk(studentId, {
        ...locked,
        attributes: ['id', 'name']
      })

      if (!student) return { ok: false, code: 'STUDENT_NOT_FOUND' }

      const current = await findActiveBill(locked)
      if (current) return { ok: true, created: false, bill: current }

      if (supplemental && !await findIssuedBillForMonth(studentId, billingMonth, transaction)) {
        return { ok: false, code: 'SUPPLEMENT_REQUIRES_ISSUED_BILL' }
      }

      const fees = extraOnly ? {ok:true,items:[],totalAmount:0}
        : buildDraftCourseFeeItems(await getDraftPricing({ studentId, billingMonth, courseId }, transaction))
      if (!fees.ok) return fees

      if (typeof student.name !== 'string' || !student.name.trim() || student.name.trim().length > 255) {
        return { ok: false, code: 'STUDENT_NAME_UNCONFIRMED' }
      }

      const draftNo = await allocateTuitionDocumentNo('draft', new Date(), transaction)
      const bill = await TuitionBill.create({
        draftNo,
        StudentId: studentId,
        SupplementCourseId: courseId ?? null,
        isExtraSupplement: extraOnly,
        billingMonth,
        studentNameSnapshot: student.name.trim(),
        currency: 'TWD',
        status: TUITION_BILL_STATUS.DRAFT,
        totalAmount: fees.totalAmount
      }, { transaction })

      if (fees.items.length) await TuitionBillItem.bulkCreate(fees.items.map(item => ({
        ...item, TuitionBillId: bill.id
      })), { transaction })

      {
        await AuditLog.create({
          actorId,
          entityType: 'TuitionBill',
          entityId: bill.id,
          action: 'create',
          after: { billingMonth, courseId: courseId ?? null, extraOnly, draftNo, status: bill.status, totalAmount: bill.totalAmount },
          reason: extraOnly ? '建立額外費用補單草稿' : supplemental ? '建立課程補單草稿' : '建立主帳單草稿'
        }, { transaction })
      }

      return {
        ok: true, created: true,
        bill: { id: bill.id, draftNo, billNo: null, status: bill.status, totalAmount: bill.totalAmount }
      }
    })
  } catch (error) {
    if (error instanceof ReferenceNumberExhaustedError) return { ok: false, code: 'DRAFT_NUMBER_EXHAUSTED' }
    if (!(error instanceof UniqueConstraintError)) throw error
    const current = await findActiveBill()
    if (!current) throw error
    return { ok: true, created: false, bill: current }
  }
}

async function refreshTuitionBillDraft({ billId, billVersion, actorId } = {}) {
  const isId = n => Number.isSafeInteger(n) && n > 0
  if (
    ![billId, actorId].every(isId) ||
    !Number.isSafeInteger(billVersion) || billVersion < 0 ||
    billVersion >= MAX_TUITION_BILL_VERSION
  ) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  return sequelize.transaction({
    isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED
  }, async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const owner = await TuitionBill.findByPk(billId, {
      attributes: ['StudentId'],
      raw: true,
      transaction
    })
    if (!owner) return { ok: false, code: 'BILL_NOT_FOUND' }

    // 與正式出帳相同：先鎖學生和草稿，再讀取計費資料。
    const locked = { transaction, lock: transaction.LOCK.UPDATE }
    const student = await Student.findByPk(owner.StudentId, { ...locked, attributes: ['id'] })
    const bill = await TuitionBill.findByPk(billId, locked)

    if (!bill) return { ok: false, code: 'BILL_NOT_FOUND' }
    if (bill.status !== TUITION_BILL_STATUS.DRAFT) return { ok: false, code: 'BILL_NOT_DRAFT' }
    if (bill.version !== billVersion || bill.StudentId !== owner.StudentId) {
      return { ok: false, code: 'BILL_VERSION_CONFLICT' }
    }
    if (!student) return { ok: false, code: 'STUDENT_NOT_FOUND' }
    if (bill.isExtraSupplement) return {ok:false,code:'EXTRA_ONLY_BILL'}

    const savedItems = await TuitionBillItem.findAll({
      attributes: ['CourseId', 'kind', 'descriptionSnapshot', 'quantity', 'unitPrice', 'amount', 'sourceSnapshot'],
      where: { TuitionBillId: bill.id },
      order: [['CourseId', 'ASC'], ['id', 'ASC']],
      raw: true,
      transaction
    })

    if (savedItems.length === 0) return { ok: false, code: 'BILL_HAS_NO_ITEMS' }
    if (savedItems.some(item => !Number.isSafeInteger(item.amount))) {
      return { ok: false, code: 'INVALID_BILL_AMOUNT' }
    }

    const savedTotal = savedItems.reduce((sum, item) => sum + item.amount, 0)
    if (!Number.isSafeInteger(savedTotal) || savedTotal < 0 || savedTotal !== bill.totalAmount) {
      return { ok: false, code: 'DRAFT_TOTAL_MISMATCH' }
    }

    if (bill.SupplementCourseId != null &&
        !await findIssuedBillForMonth(bill.StudentId, bill.billingMonth, transaction)) {
      return { ok: false, code: 'SUPPLEMENT_REQUIRES_ISSUED_BILL' }
    }
    const preview = await getDraftPricing({
      studentId: bill.StudentId,
      billingMonth: bill.billingMonth,
      courseId: bill.SupplementCourseId ?? undefined
    }, transaction)
    const fees = buildDraftCourseFeeItems(preview)
    if (!fees.ok) return fees

    const preservedTotal = savedItems.reduce((sum, item) =>
      item.kind === TUITION_BILL_ITEM_KIND.COURSE_FEE ? sum : sum + item.amount, 0
    )
    const totalAmount = fees.totalAmount + preservedTotal
    if (!Number.isSafeInteger(totalAmount) || totalAmount > MAX_TUITION_BILL_ITEM_AMOUNT) {
      return { ok: false, code: 'INVALID_AMOUNT' }
    }
    if (totalAmount < 0) {
      return { ok: false, code: 'DRAFT_CREDITS_EXCEED_UPDATED_TOTAL' }
    }

    const savedCourseFees = savedItems.filter(item => item.kind === TUITION_BILL_ITEM_KIND.COURSE_FEE)
    if (isDeepStrictEqual(savedCourseFees, fees.items)) {
      return { ok: true, changed: false, billId: bill.id, totalAmount, version: bill.version }
    }

    const before = { totalAmount: bill.totalAmount, version: bill.version, courseFees: savedCourseFees }
    const version = bill.version + 1

    await TuitionBillItem.destroy({
      where: { TuitionBillId: bill.id, kind: TUITION_BILL_ITEM_KIND.COURSE_FEE },
      transaction
    })
    await TuitionBillItem.bulkCreate(fees.items.map(item => ({
      ...item,
      TuitionBillId: bill.id
    })), { transaction })
    await bill.update({ totalAmount, version }, { transaction })

    await AuditLog.create({
      actorId,
      entityType: 'TuitionBill',
      entityId: bill.id,
      action: 'update',
      before,
      after: { totalAmount, version, courseFees: fees.items },
      reason: '更新草稿課程明細'
    }, { transaction })

    return { ok: true, changed: true, billId: bill.id, totalAmount, version }
  })
}

async function setTuitionBillDraftDiscount({ billId, billVersion, actorId, amount, reason } = {}) {
  const isId = n => Number.isSafeInteger(n) && n > 0
  if (
    ![billId, actorId].every(isId) ||
    !Number.isSafeInteger(billVersion) || billVersion < 0 || billVersion >= MAX_TUITION_BILL_VERSION
  ) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_TUITION_BILL_ITEM_AMOUNT) {
    return { ok: false, code: 'INVALID_DISCOUNT_AMOUNT' }
  }
  const note = typeof reason === 'string' ? reason.trim() : ''
  if (!note || note.length > 255) {
    return { ok: false, code: 'INVALID_DISCOUNT_REASON' }
  }

  return sequelize.transaction(async transaction => {
    const bill = await TuitionBill.findByPk(billId, { transaction, lock: transaction.LOCK.UPDATE })
    if (!bill) return { ok: false, code: 'BILL_NOT_FOUND' }
    if (bill.status !== TUITION_BILL_STATUS.DRAFT) return { ok: false, code: 'BILL_NOT_DRAFT' }
    if (bill.version !== billVersion) return { ok: false, code: 'BILL_VERSION_CONFLICT' }

    const items = await TuitionBillItem.findAll({
      attributes: ['id', 'kind', 'quantity', 'unitPrice', 'amount', 'reason', 'CourseId', 'ExtraFeeId', 'ActiveLeaveAttendId'],
      where: { TuitionBillId: bill.id },
      transaction
    })
    if (items.length === 0) return { ok: false, code: 'BILL_HAS_NO_ITEMS' }
    if (bill.totalAmount > MAX_TUITION_BILL_ITEM_AMOUNT || items.some(item =>
      Math.abs(item.amount) > MAX_TUITION_BILL_ITEM_AMOUNT || item.unitPrice > MAX_TUITION_BILL_ITEM_AMOUNT
    )) return { ok: false, code: 'INVALID_BILL_AMOUNT' }
    if (items.some(item => !Number.isSafeInteger(item.amount))) {
      return { ok: false, code: 'INVALID_BILL_AMOUNT' }
    }
    const savedTotal = items.reduce((sum, item) => sum + item.amount, 0)
    if (!Number.isSafeInteger(savedTotal) || savedTotal < 0 || savedTotal !== bill.totalAmount) {
      return { ok: false, code: 'DRAFT_TOTAL_MISMATCH' }
    }

    const discount = readTuitionBillDiscount(items)
    if (!discount.ok) return discount
    const current = discount.item
    const currentAmount = current?.unitPrice ?? 0
    const totalAmount = savedTotal + currentAmount - amount
    if (totalAmount < 0) return { ok: false, code: 'DISCOUNT_EXCEEDS_DRAFT_TOTAL' }
    if (!Number.isSafeInteger(totalAmount) || totalAmount > MAX_TUITION_BILL_ITEM_AMOUNT) {
      return { ok: false, code: 'INVALID_AMOUNT' }
    }
    if (currentAmount === amount && current?.reason === note) {
      return { ok: true, changed: false, billId: bill.id, totalAmount, version: bill.version }
    }

    const before = {
      totalAmount: bill.totalAmount,
      version: bill.version,
      discount: current ? { billItemId: current.id, amount: currentAmount, reason: current.reason } : null
    }
    const values = { unitPrice: amount, amount: -amount, reason: note }
    const item = current
      ? await current.update(values, { transaction })
      : await TuitionBillItem.create({
          TuitionBillId: bill.id,
          kind: TUITION_BILL_ITEM_KIND.DISCOUNT,
          descriptionSnapshot: '帳單折扣',
          quantity: 1,
          ...values
        }, { transaction })

    const version = bill.version + 1
    await bill.update({ totalAmount, version }, { transaction })
    await AuditLog.create({
      actorId,
      entityType: 'TuitionBill',
      entityId: bill.id,
      action: 'update',
      before,
      after: { totalAmount, version, discount: { billItemId: item.id, amount, reason: note } },
      reason: note
    }, { transaction })

    return { ok: true, changed: true, billId: bill.id, totalAmount, version }
  })
}

async function removeTuitionBillDraftAdjustment({ billId, billItemId, billVersion, actorId } = {}) {
  const isId = n => Number.isSafeInteger(n) && n > 0
  if (
    ![billId, billItemId, actorId].every(isId) ||
    !Number.isSafeInteger(billVersion) || billVersion < 0 ||
    billVersion >= MAX_TUITION_BILL_VERSION
  ) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const bill = await TuitionBill.findByPk(billId, {
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!bill) return { ok: false, code: 'BILL_NOT_FOUND' }
    if (bill.status !== TUITION_BILL_STATUS.DRAFT) return { ok: false, code: 'BILL_NOT_DRAFT' }
    if (bill.version !== billVersion) {
      return { ok: false, code: 'BILL_VERSION_CONFLICT' }
    }

    const items = await TuitionBillItem.findAll({
      attributes: [
        'id', 'CourseId', 'ExtraFeeId', 'kind', 'descriptionSnapshot',
        'quantity', 'unitPrice', 'amount', 'reason', 'sourceSnapshot', 'ActiveLeaveAttendId'
      ],
      where: { TuitionBillId: bill.id },
      raw: true,
      transaction
    })

    const item = items.find(row => row.id === billItemId)
    if (!item) return { ok: false, code: 'BILL_ITEM_NOT_FOUND' }
    if (!Object.hasOwn(DRAFT_ADJUSTMENT_REMOVAL_REASONS, item.kind)) {
      return { ok: false, code: 'BILL_ITEM_NOT_REMOVABLE' }
    }

    if (
      items.some(row => !Number.isSafeInteger(row.amount)) ||
      (item.kind === TUITION_BILL_ITEM_KIND.EXTRA_FEE ? item.amount <= 0 : item.amount >= 0)
    ) {
      return { ok: false, code: 'INVALID_BILL_AMOUNT' }
    }

    const savedTotal = items.reduce((sum, row) => sum + row.amount, 0)
    if (!Number.isSafeInteger(savedTotal) || savedTotal < 0 || savedTotal !== bill.totalAmount) {
      return { ok: false, code: 'DRAFT_TOTAL_MISMATCH' }
    }

    const totalAmount = savedTotal - item.amount
    if (!Number.isSafeInteger(totalAmount) || totalAmount > MAX_TUITION_BILL_ITEM_AMOUNT) {
      return { ok: false, code: 'INVALID_AMOUNT' }
    }
    if (totalAmount < 0) {
      return { ok: false, code: 'DRAFT_CREDITS_EXCEED_UPDATED_TOTAL' }
    }

    if (item.kind === TUITION_BILL_ITEM_KIND.LEAVE_CREDIT || item.ActiveLeaveAttendId != null) {
      if (!await canReleaseLeaveCredits({ Attend, Calendar, Course }, bill.StudentId, [item], transaction)) {
        return { ok: false, code: 'LEAVE_CREDIT_REQUIRES_REVIEW' }
      }
    }

    const before = { totalAmount: bill.totalAmount, version: bill.version, item }
    const version = bill.version + 1

    const removed = await TuitionBillItem.destroy({
      where: { id: item.id, TuitionBillId: bill.id, kind: item.kind },
      transaction
    })
    if (removed !== 1) return { ok: false, code: 'BILL_ITEM_NOT_FOUND' }

    await bill.update({ totalAmount, version }, { transaction })
    await AuditLog.create({
      actorId,
      entityType: 'TuitionBill',
      entityId: bill.id,
      action: 'update',
      before,
      after: { totalAmount, version, removedBillItemId: item.id },
      reason: DRAFT_ADJUSTMENT_REMOVAL_REASONS[item.kind]
    }, { transaction })

    return { ok: true, billId: bill.id, billItemId: item.id, totalAmount, version }
  })
}

async function discardTuitionBillDraft(input) {
  return voidUnpaidTuitionBill(input, TUITION_BILL_STATUS.DRAFT)
}

async function voidIssuedTuitionBill(input) {
  return voidUnpaidTuitionBill(input, TUITION_BILL_STATUS.ISSUED)
}

async function hasTuitionBillPayment(billId, transaction) {
  const payment = await Payment.findOne({
    attributes: ['id'],
    where: { TuitionBillId: billId },
    raw: true,
    transaction
  })
  return payment != null
}

async function voidUnpaidTuitionBill({ billId, billVersion, actorId, reason } = {}, fromStatus) {
  const isId = n => Number.isSafeInteger(n) && n > 0
  const fromDraft = fromStatus === TUITION_BILL_STATUS.DRAFT
  if (
    ![billId, actorId].every(isId) ||
    !Number.isSafeInteger(billVersion) || billVersion < 0 ||
    billVersion >= MAX_TUITION_BILL_VERSION
  ) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  const note = typeof reason === 'string' ? reason.trim() : ''
  if (!note || note.length > 255) {
    return { ok: false, code: fromDraft ? 'INVALID_DISCARD_REASON' : 'INVALID_VOID_REASON' }
  }

  return sequelize.transaction({
    isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED
  }, async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const owner = await TuitionBill.findByPk(billId, { attributes: ['StudentId'], raw: true, transaction })
    if (!owner) return { ok: false, code: 'BILL_NOT_FOUND' }
    const locked = { transaction, lock: transaction.LOCK.UPDATE }
    const student = await Student.findByPk(owner.StudentId, { ...locked, attributes: ['id'] })
    const bill = await TuitionBill.findByPk(billId, locked)

    if (!bill) return { ok: false, code: 'BILL_NOT_FOUND' }
    if (!student || bill.StudentId !== owner.StudentId) {
      return { ok: false, code: 'BILL_VERSION_CONFLICT' }
    }
    const matchesIssueState = fromDraft ? bill.issuedAt == null : bill.issuedAt != null
    if (bill.status === TUITION_BILL_STATUS.VOID && matchesIssueState) {
      return { ok: true, changed: false, billId: bill.id }
    }
    if (bill.status !== fromStatus || !matchesIssueState) {
      return { ok: false, code: fromDraft ? 'BILL_NOT_DRAFT' : 'BILL_NOT_ISSUED' }
    }
    if (bill.version !== billVersion) {
      return { ok: false, code: 'BILL_VERSION_CONFLICT' }
    }

    if (!fromDraft && await checkIssuedSnapshot(TuitionBillItem,bill,transaction) === 'mismatch') {
      return { ok:false, code:'ISSUED_SNAPSHOT_MISMATCH' }
    }
    if (await hasTuitionBillPayment(bill.id, transaction) || await hasTuitionBillRefund(bill.id, transaction)) {
      return { ok: false, code: fromDraft ? 'DRAFT_HAS_PAYMENT' : 'BILL_HAS_PAYMENT' }
    }

    if (!fromDraft && bill.SupplementCourseId == null && !bill.isExtraSupplement) {
      const dependents = await TuitionBill.findAll({attributes:['id'],where:{StudentId:bill.StudentId,billingMonth:bill.billingMonth,status:{[Op.in]:[TUITION_BILL_STATUS.DRAFT,TUITION_BILL_STATUS.ISSUED]},id:{[Op.ne]:bill.id}},limit:1,raw:true,transaction})
      if (dependents.length) return {ok:false,code:'BILL_HAS_SUPPLEMENTS'}
    }

    const activeCreditWhere = {
      TuitionBillId: bill.id,
      ActiveLeaveAttendId: { [Op.ne]: null }
    }
    const activeCredits = await TuitionBillItem.findAll({
      attributes: ['id', 'kind', 'ActiveLeaveAttendId', 'sourceSnapshot'],
      where: activeCreditWhere,
      order: [['id', 'ASC']],
      raw: true,
      transaction
    })

    if (activeCredits.some(item =>
      item.kind !== TUITION_BILL_ITEM_KIND.LEAVE_CREDIT ||
      !isId(item.ActiveLeaveAttendId) ||
      item.sourceSnapshot?.attendId !== item.ActiveLeaveAttendId
    )) {
      return { ok: false, code: 'LEAVE_CREDIT_REQUIRES_REVIEW' }
    }

    if (!await canReleaseLeaveCredits({ Attend, Calendar, Course }, bill.StudentId, activeCredits, transaction) ||
        await hasDependentLeaveCredits({ TuitionBill, TuitionBillItem }, Op, bill, transaction)) {
      return { ok: false, code: 'LEAVE_CREDIT_REQUIRES_REVIEW' }
    }

    const releasedCredits = activeCredits.map(item => ({
      billItemId: item.id,
      attendId: item.ActiveLeaveAttendId
    }))
    const before = {
      status: bill.status,
      totalAmount: bill.totalAmount,
      version: bill.version,
      activeLeaveCredits: releasedCredits
    }
    const version = bill.version + 1

    if (releasedCredits.length > 0) {
      await TuitionBillItem.update({ ActiveLeaveAttendId: null }, {
        where: activeCreditWhere,
        transaction
      })
    }

    if (!fromDraft) {
      await TuitionCourseClaim.update({ releasedAt: new Date() }, {
        where: { TuitionBillId: bill.id, releasedAt: null }, transaction
      })
    }
    await bill.update({ status: TUITION_BILL_STATUS.VOID, version }, { transaction })
    await AuditLog.create({
      actorId,
      entityType: 'TuitionBill',
      entityId: bill.id,
      action: 'update',
      before,
      after: { ...before, status: TUITION_BILL_STATUS.VOID, version, activeLeaveCredits: [] },
      reason: note
    }, { transaction })

    return {
      ok: true,
      changed: true,
      billId: bill.id,
      version,
      releasedCreditCount: releasedCredits.length
    }
  })
}

async function getTuitionBillDetails(billId) {
  if (!Number.isSafeInteger(billId) || billId < 1) {
    return { ok: false, code: 'INVALID_BILL_ID' }
  }

  return readTuitionSnapshot(async transaction => {
    const bill = await TuitionBill.findByPk(billId, {
      attributes: [
        'id', 'draftNo', 'billNo', 'StudentId', 'billingMonth', 'studentNameSnapshot', 'SupplementCourseId',
        'status', 'totalAmount', 'version', 'issuedAt', 'currency', 'issuedSnapshotHash','isExtraSupplement'
      ],
      include: [{
        model: TuitionBillItem,
        as: 'items',
        include: [{ model: Course, attributes: ['courseNo'], required: false }],
        attributes: [
          ...ITEMS
        ]
      }, { model: Student, attributes: ['studentNo'], required: false }],
      order: [[{ model: TuitionBillItem, as: 'items' }, 'id', 'ASC']],
      transaction
    })

    if (!bill) return { ok: false, code: 'BILL_NOT_FOUND' }

    const savedBill = bill.toJSON()
    const addedFeeIds = new Set(savedBill.items.map(item => item.ExtraFeeId))

    const extraFees = savedBill.status === TUITION_BILL_STATUS.DRAFT
      ? (await ExtraFee.findAll({
          attributes: ['id', 'name', 'price'],
          order: [['name', 'ASC'], ['id', 'ASC']],
          raw: true,
          transaction
        })).filter(fee => isUsableBillExtraFee(fee) && !addedFeeIds.has(fee.id))
      : []

    const leaveCreditData = await getDraftLeaveCreditOptions(savedBill, { transaction })

    const isIssued = savedBill.status === TUITION_BILL_STATUS.ISSUED
    const payments = isIssued ? await getPaidTuitionBillPayments([savedBill.id], transaction) : []
    const correctedPayments = isIssued ? await Payment.findAll({
      attributes:['id','time','amount','correctedAt','correctedBy','correctionReason'],
      where:{TuitionBillId:savedBill.id,isPaid:false,correctedAt:{[Op.ne]:null}},raw:true,transaction
    }) : []
    const snapshotStatus = (isIssued || savedBill.issuedAt != null || savedBill.issuedSnapshotHash != null) ? inspectIssuedSnapshot(savedBill, savedBill.items) : null
    const paymentStatus = isIssued ? (snapshotStatus === 'mismatch'
      ? {ok:false, code:'ISSUED_SNAPSHOT_MISMATCH'} : summarizeTuitionBillPayments(savedBill, payments)) : null
    const paymentAllocation = paymentStatus?.ok && paymentStatus.totalAmount > 0
      ? await paymentAllocationService.getAllocationState({ items: savedBill.items, payments, paymentStatus }, transaction)
      : null
    const refundSummary = paymentStatus?.ok && paymentStatus.paidAmount > 0
      ? await getTuitionBillRefundSummary(savedBill.id, { paymentStatus, paymentAllocation }, transaction)
      : null

    const canVoidIssuedBill =
      savedBill.issuedAt != null &&
      paymentStatus?.ok === true &&
      paymentStatus.paidAmount === 0 &&
      !(await hasTuitionBillPayment(savedBill.id, transaction)) &&
      !(await hasTuitionBillRefund(savedBill.id, transaction))

    const history = await getTuitionBillHistoryData(savedBill.id, transaction)

    return {
      ok: true,
      bill: savedBill,
      extraFees,
      leaveCreditData,
      paymentStatus,
      payments,
      correctedPayments,
      paymentAllocation,
      refundSummary,
      canVoidIssuedBill,
      history,
      snapshotStatus
    }
  })
}

async function getTuitionBillHistoryData(billId, transaction) {
  const logs = await AuditLog.findAll({
    attributes: ['actorId', 'before', 'after', 'reason', 'occurredAt'],
    where: { entityType: 'TuitionBill', entityId: billId },
    order: [['id', 'DESC']],
    limit: TUITION_BILL_HISTORY_LIMIT,
    raw: true,
    transaction
  })

  const actorIds = [...new Set(logs.map(log => log.actorId))]
  const actors = actorIds.length === 0
    ? []
    : await User.findAll({
        attributes: ['id', 'name', 'userNo'],
        where: { id: { [Op.in]: actorIds } },
        raw: true,
        transaction
      })

  return { logs, actors, limit: TUITION_BILL_HISTORY_LIMIT }
}

async function addTuitionBillExtraFee({ billId, extraFeeId, quantity, billVersion }) {
  if (
    ![billId, extraFeeId, quantity].every(n => Number.isSafeInteger(n) && n > 0) ||
    quantity > MAX_EXTRA_FEE_QUANTITY ||
    !Number.isSafeInteger(billVersion) ||
    billVersion < 0
  ) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  return sequelize.transaction(async transaction => {
    const bill = await TuitionBill.findByPk(billId, {
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!bill) return { ok: false, code: 'BILL_NOT_FOUND' }
    if (bill.status !== TUITION_BILL_STATUS.DRAFT) return { ok: false, code: 'BILL_NOT_DRAFT' }
    if (bill.version !== billVersion) {
      return { ok: false, code: 'BILL_VERSION_CONFLICT' }
    }

    const existing = await TuitionBillItem.findOne({
      where: { TuitionBillId: bill.id, ExtraFeeId: extraFeeId },
      attributes: ['id'],
      transaction
    })
    if (existing) return { ok: false, code: 'EXTRA_FEE_ALREADY_ADDED' }

    const fee = await ExtraFee.findByPk(extraFeeId, {
      attributes: ['name', 'price'],
      transaction,
      lock: transaction.LOCK.SHARE
    })
    if (!isUsableBillExtraFee(fee)) {
      return { ok: false, code: 'EXTRA_FEE_UNAVAILABLE' }
    }

    const amount = fee.price * quantity
    const totalAmount = bill.totalAmount + amount

    if (
      !Number.isSafeInteger(bill.totalAmount) || bill.totalAmount < 0 ||
      !Number.isSafeInteger(totalAmount) || amount > MAX_TUITION_BILL_ITEM_AMOUNT ||
      totalAmount > MAX_EXTRA_FEE_BILL_AMOUNT ||
      billVersion >= MAX_TUITION_BILL_VERSION
    ) {
      return { ok: false, code: 'INVALID_AMOUNT' }
    }

    await TuitionBillItem.create({
      TuitionBillId: bill.id,
      kind: TUITION_BILL_ITEM_KIND.EXTRA_FEE,
      CourseId: null,
      ExtraFeeId: extraFeeId,
      descriptionSnapshot: fee.name.trim(),
      quantity,
      unitPrice: fee.price,
      amount,
      reason: '',
      sourceSnapshot: { extraFeeId }
    }, { transaction })

    await bill.update({ totalAmount, version: billVersion + 1 }, { transaction })
    return { ok: true }
  })
}

async function issueTuitionBill({ billId, billVersion, actorId, leaveCreditSkipKey, leaveCreditSkipReason } = {}) {
  const isId = n => Number.isSafeInteger(n) && n > 0
  if (
    ![billId, actorId].every(isId) ||
    !Number.isSafeInteger(billVersion) || billVersion < 0 ||
    billVersion >= MAX_TUITION_BILL_VERSION
  ) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  return sequelize.transaction({
    isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED
  }, async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const owner = await TuitionBill.findByPk(billId, {
      attributes: ['StudentId', 'billingMonth'],
      raw: true,
      transaction
    })
    if (!owner) return { ok: false, code: 'BILL_NOT_FOUND' }

    // 和建立草稿、異動選課維持相同順序：先鎖學生。
    const locked = { transaction, lock: transaction.LOCK.UPDATE }
    const student = await Student.findByPk(owner.StudentId, { ...locked, attributes: ['id'] })

    // 和加入折抵相同，先鎖來源帳單，再鎖本張帳單。
    const sourceMonth = previousMonthWindow(owner.billingMonth)?.reviewMonth
    if (student && sourceMonth) {
      await TuitionBill.findAll({
        ...locked,
        attributes: ['id'],
        order: [['id', 'ASC']],
        where: {
          StudentId: owner.StudentId,
          billingMonth: { [Op.lt]:owner.billingMonth },
          status: { [Op.in]: [TUITION_BILL_STATUS.DRAFT, TUITION_BILL_STATUS.ISSUED] }
        }
      })
    }

    const bill = await TuitionBill.findByPk(billId, locked)

    if (!bill) return { ok: false, code: 'BILL_NOT_FOUND' }
    if (bill.status === TUITION_BILL_STATUS.ISSUED) {
      if (await checkIssuedSnapshot(TuitionBillItem,bill,transaction) === 'mismatch') return {ok:false,code:'ISSUED_SNAPSHOT_MISMATCH'}
      return { ok: true, changed: false, billId, billNo: bill.billNo }
    }
    if (bill.status !== TUITION_BILL_STATUS.DRAFT) return { ok: false, code: 'BILL_NOT_DRAFT' }
    if (bill.version !== billVersion) {
      return { ok: false, code: 'BILL_VERSION_CONFLICT' }
    }

    const items = await TuitionBillItem.findAll({
      attributes: ITEMS,
      where: { TuitionBillId: bill.id },
      raw: true,
      transaction
    })

    if (items.length === 0) return { ok: false, code: 'BILL_HAS_NO_ITEMS' }
    const draftCheck = validateDraftForIssue(bill,items)
    if (!draftCheck.ok) return draftCheck

    if (!student || bill.StudentId !== owner.StudentId || bill.billingMonth !== owner.billingMonth) {
      return { ok: false, code: 'DRAFT_COURSE_FEES_REQUIRE_REVIEW' }
    }

    const skipRequested = leaveCreditSkipKey !== undefined || leaveCreditSkipReason !== undefined
    let remainingCredits = null
    let skipNote = ''
    if (bill.isExtraSupplement) {
      if (skipRequested) return {ok:false,code:'INVALID_INPUT'}
      if (!await findIssuedBillForMonth(bill.StudentId,bill.billingMonth,transaction)) {
        return {ok:false,code:'SUPPLEMENT_REQUIRES_ISSUED_BILL'}
      }
    } else {
      const input = {
        studentId: bill.StudentId,
        billingMonth: bill.billingMonth,
        courseId: bill.SupplementCourseId ?? undefined
      }
      if (input.courseId !== undefined &&
          !await findIssuedBillForMonth(bill.StudentId, bill.billingMonth, transaction)) {
        return { ok: false, code: 'SUPPLEMENT_REQUIRES_ISSUED_BILL' }
      }
      const preview = await getDraftPricing(input, transaction)
      if (!preview.ok && preview.code === 'NO_UNBILLED_COURSE_FEES') return preview

      if (
        !preview.ok ||
        preview.reviewItems.some(item => !DRAFT_NON_BLOCKING_REVIEW_CODES.has(item.code)) ||
        !hasMatchingDraftCourseFees(items, preview.courses)
      ) {
        return { ok: false, code: 'DRAFT_COURSE_FEES_REQUIRE_REVIEW' }
      }

      const leaveData = await getPreviousMonthLeaveReviews(input, transaction)
      if (!leaveData || leaveData.timezoneError) {
        return { ok: false, code: 'LEAVE_REVIEW_UNAVAILABLE' }
      }

      if (leaveData.rows.some(row => row.compensationConflict)) return { ok: false, code: 'LEAVE_COMPENSATION_CONFLICT' }
      const pendingCount = leaveData.rows.filter(row =>
        !['approved', 'rejected'].includes(row.reviewDecision)
      ).length
      if (pendingCount > 0) {
        return { ok: false, code: 'PENDING_LEAVE_REVIEWS', pendingCount }
      }

      const approvedIds = new Set(
        leaveData.rows
          .filter(row => row.reviewDecision === 'approved')
          .map(row => row.attendId)
      )

      for (const item of items) {
        if (item.kind !== TUITION_BILL_ITEM_KIND.LEAVE_CREDIT) continue

        const invalid = {
          ok: false,
          code: 'LEAVE_CREDIT_REQUIRES_REVIEW',
          billItemId: item.id
        }
        if (input.courseId !== undefined && item.CourseId !== input.courseId) return invalid
        const attendId = item.ActiveLeaveAttendId
        const snapshot = item.sourceSnapshot

        if (
          !approvedIds.has(attendId) || snapshot?.attendId !== attendId ||
          item.quantity !== 1 || !Number.isSafeInteger(item.unitPrice) ||
          item.unitPrice <= 0 || item.amount !== -item.unitPrice
        ) return invalid

        const result = await findPreviousMonthLeaveBillSource({ ...input, attendId }, transaction)
        const source = result.source
        if (
          !result.ok || source.billStatus !== TUITION_BILL_STATUS.ISSUED ||
          source.billId !== snapshot.sourceBillId ||
          source.billItemId !== snapshot.sourceBillItemId ||
          source.calendarId !== snapshot.calendarId ||
          source.billingMonth !== snapshot.sourceBillingMonth ||
          source.courseId !== item.CourseId ||
          source.originalUnitPrice !== item.unitPrice ||
          snapshot.originalUnitPrice !== item.unitPrice
        ) return invalid

        const payment = await getTuitionBillPaymentStatus(source.billId, transaction)
        if (!payment.ok || !payment.isFullyPaid || await hasTuitionBillRefund(source.billId, transaction)) {
          return invalid
        }
      }

      remainingCredits = await getDraftLeaveCreditOptions(bill, { leaveData, transaction })
      if (!remainingCredits?.ok) return { ok: false, code: 'LEAVE_REVIEW_UNAVAILABLE' }

      if (!skipRequested && remainingCredits.options.length > 0) {
        return {
          ok: false,
          code: 'UNAPPLIED_LEAVE_CREDITS',
          creditCount: remainingCredits.options.length
        }
      }

      if (skipRequested) {
        if (!remainingCredits.optionKey || leaveCreditSkipKey !== remainingCredits.optionKey) {
          return { ok: false, code: 'LEAVE_CREDIT_OPTIONS_CHANGED' }
        }

        skipNote = typeof leaveCreditSkipReason === 'string' ? leaveCreditSkipReason.trim() : ''
        if (!skipNote || skipNote.length > 255) {
          return { ok: false, code: 'INVALID_LEAVE_CREDIT_SKIP_REASON' }
        }
      }
    }

    const claims = buildCourseClaims(bill, items)
    if (!claims) return { ok: false, code: 'ISSUED_COURSE_FEES_REQUIRE_REVIEW' }
    if (claims.length) {
      try {
        await TuitionCourseClaim.bulkCreate(claims, { transaction })
      } catch (error) {
        if (error instanceof UniqueConstraintError) throw new CourseClaimConflict()
        throw error
      }
    }
    const issuedAt = new Date(Math.floor(Date.now()/1000)*1000)
    const billNo = await allocateTuitionDocumentNo('bill', issuedAt, transaction)
    const version = bill.version + 1
    const before = {
      status: bill.status,
      issuedAt: bill.issuedAt ?? null,
      totalAmount: bill.totalAmount,
      version: bill.version
    }

    const issuedSnapshotHash = computeIssuedSnapshotHash(bill,items,{billNo,issuedAt})
    await bill.update({ status: TUITION_BILL_STATUS.ISSUED, billNo, issuedAt, version, issuedSnapshotHash }, { transaction })
    const salaryPlans=issuedPlans(bill,items,paymentAllocationService.buildPayableItems(items,bill.totalAmount),issuedSnapshotHash,'issued',issuedAt)
    if(salaryPlans.length)await SalaryTuitionPlan.bulkCreate(salaryPlans,{transaction})
    await AuditLog.create({
      actorId,
      entityType: 'TuitionBill',
      entityId: bill.id,
      action: 'update',
      before,
      after: {
        ...before,
        status: TUITION_BILL_STATUS.ISSUED,
        issuedAt: issuedAt.toISOString(),
        billNo,
        issuedSnapshotHash,
        version,
        ...(skipRequested ? { skippedLeaveCredits: remainingCredits.optionSnapshot } : {})
      },
      reason: skipNote || '正式出帳'
    }, { transaction })

    return { ok: true, changed: true, billId: bill.id, billNo, issuedAt, version }
  }).catch(error => {
    if (error instanceof CourseClaimConflict) return { ok: false, code: 'ISSUED_COURSE_FEES_REQUIRE_REVIEW' }
    if (error instanceof ReferenceNumberExhaustedError) return { ok: false, code: 'BILL_NUMBER_EXHAUSTED' }
    throw error
  })
}

function isUsableBillExtraFee(fee) {
  return typeof fee?.name === 'string' &&
    fee.name.trim() !== '' &&
    Number.isInteger(fee.price) &&
    fee.price > 0 &&
    fee.price <= MAX_EXTRA_FEE_PRICE
}

module.exports = {
  createTuitionBillDraft,
  createSupplementalTuitionBillDraft,
  createExtraTuitionBillDraft,
  getSupplementalTuitionOptions,
  getMonthlyTuitionWorkflow,
  refreshTuitionBillDraft,
  setTuitionBillDraftDiscount,
  removeTuitionBillDraftAdjustment,
  discardTuitionBillDraft,
  voidIssuedTuitionBill,
  getTuitionBillDetails,
  addTuitionBillExtraFee,
  getPreviousMonthLeaveReviews,
  recordPreviousMonthLeaveReview,
  issueTuitionBill,
  addLeaveCreditToDraft
}
