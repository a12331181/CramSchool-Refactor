// 請假折抵審核、來源定位、草稿加入與候選項目；不依賴帳單流程服務，避免循環相依。
const { createHash } = require('node:crypto')
const { REGULAR, isStandaloneMakeup } = require('../utils/sessionKind')
const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { readCompensation, compensationState } = require('./absenceCompensationRules')
const ATTEND_STATUS = require('../constants/attendStatus')
const { COURSE_TYPES } = require('../constants/courseOptions')
const COURSE_SESSION_STATUS = require('../constants/courseSessionStatus')
const TUITION_BILL_ITEM_KIND = require('../constants/tuitionBillItemKind')
const TUITION_BILL_STATUS = require('../constants/tuitionBillStatus')
const { MAX_TUITION_BILL_VERSION, MAX_TUITION_BILL_ITEM_AMOUNT } = require('../constants/tuitionBillLimits')
const { parseTaipeiDateTime, getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')

function previousMonthWindow(billingMonth) {
  if (
    typeof billingMonth !== 'string' ||
    billingMonth.length !== 7 ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(billingMonth)
  ) return null

  const until = parseTaipeiDateTime(`${billingMonth}-01T00:00`)
  if (!until) return null

  const reviewMonth = getTaipeiDate(new Date(until.getTime() - 1)).slice(0, 7)
  const from = parseTaipeiDateTime(`${reviewMonth}-01T00:00`)

  return from ? { reviewMonth, from, until } : null
}

function createTuitionLeaveService(models, { Op, UniqueConstraintError, ValidationError, getTuitionBillPaymentStatus, hasTuitionBillRefund }) {
  const { Attend, Calendar, Course, Student, TuitionBill, TuitionBillItem, TuitionLeaveReview, MakeupLesson, sequelize } = models

  async function getPreviousMonthLeaveReviews({ studentId, billingMonth, courseId }, transaction) {
    const range = previousMonthWindow(billingMonth)
    if (!Number.isSafeInteger(studentId) || studentId < 1 || !range) return null

    const driverTimezone = sequelize.options.dialectOptions?.timezone
    if (
      sequelize.options.timezone !== '+00:00' ||
      (driverTimezone !== undefined && driverTimezone !== '+00:00')
    ) {
      return { reviewMonth: range.reviewMonth, rows: [], timezoneError: true }
    }

    const attends = await Attend.findAll({
      attributes: ['id', 'reason', 'version'],
      where: { StudentId: studentId, status: ATTEND_STATUS.EXCUSED },
      include: [{
        model: Calendar,
        required: true,
        attributes: ['startAt'],
        where: {
          ...(courseId === undefined ? {} : { CourseId: courseId }),
          sessionKind: REGULAR,
          status: { [Op.in]: [COURSE_SESSION_STATUS.SCHEDULED, COURSE_SESSION_STATUS.COMPLETED] },
          startAt: { [Op.lt]: range.until },
          endAt: { [Op.lte]: new Date() }
        },
        include: [{ model: Course, required: true, attributes: ['name', 'courseNo'] }]
      }],
      order: [[Calendar, 'startAt', 'ASC'], ['id', 'ASC']],
      transaction,
      raw: true,
      nest: true
    })

    const latestReviewByAttendId = new Map()
    const makeupByAttendId = new Map()
    const creditByAttendId = new Map()

    if (attends.length > 0) {
      const reviews = await TuitionLeaveReview.findAll({
        where: { AttendId: { [Op.in]: attends.map(attend => attend.id) } },
        order: [['id', 'DESC']],
        transaction,
        raw: true
      })

      const ids = attends.map(attend => attend.id)
      const makeups = await MakeupLesson.findAll({ where: { AttendId: { [Op.in]: ids } }, raw: true, transaction })
      const credits = await TuitionBillItem.findAll({ where: { ActiveLeaveAttendId: { [Op.in]: ids } }, attributes: ['id', 'TuitionBillId', 'ActiveLeaveAttendId'], raw: true, transaction })
      for (const makeup of makeups) makeupByAttendId.set(makeup.AttendId, makeup)
      for (const credit of credits) creditByAttendId.set(credit.ActiveLeaveAttendId, credit)
      for (const review of reviews) {
        if (!latestReviewByAttendId.has(review.AttendId)) {
          latestReviewByAttendId.set(review.AttendId, review)
        }
      }
    }

    const labels = {
      approved: '原因已核准',
      rejected: '已駁回'
    }

    return {
      reviewMonth: range.reviewMonth,
      rows: attends.map(attend => {
        const latest = latestReviewByAttendId.get(attend.id)
        const current = latest && latest.attendVersion === attend.version
          ? latest
          : null

        let decisionText = '待審核'

        if (current) {
          decisionText = labels[current.decision] ?? '待核對'
        } else if (latest) {
          decisionText = '點名已更正，待重審'
        }

        const compensation = compensationState(attend, { makeup: makeupByAttendId.get(attend.id), review: latest, credit: creditByAttendId.get(attend.id) })
        if (compensation.conflict) decisionText += '・補課與折抵衝突，待核對'
        else if (compensation.makeupReserved) decisionText += '・已有補課決定'
        return {
          // 舊月份只帶入仍具有效核准的折抵，未審核的歷史資料不攔住每個後續月份。
          deferred: new Date(attend.Calendar.startAt) < range.from,
          sourceMonth: formatTaipeiDateTime(new Date(attend.Calendar.startAt))?.slice(0,7) ?? null,
          compensationConflict: compensation.conflict,
          attendId: attend.id,
          attendVersion: attend.version,
          reviewId: latest?.id ?? 0,
          classAtText: formatTaipeiDateTime(attend.Calendar.startAt),
          courseName: attend.Calendar.Course.name,
          courseNo: attend.Calendar.Course.courseNo,
          leaveReason: attend.reason,
          decisionText,
          reviewDecision: current?.decision ?? null,
          reviewReason: current?.reason ?? ''
        }
      }).filter(row => !row.deferred || row.reviewDecision === 'approved')
    }
  }

  async function recordPreviousMonthLeaveReview({
    studentId, billingMonth, attendId, attendVersion, reviewId, decision, reason, actorId
  }) {
    const range = previousMonthWindow(billingMonth)
    const isId = n => Number.isSafeInteger(n) && n > 0
    const isVersion = n => Number.isSafeInteger(n) && n >= 0
    const note = typeof reason === 'string' ? reason.trim() : ''

    if (
      !range || ![studentId, attendId, actorId].every(isId) ||
      ![attendVersion, reviewId].every(isVersion) ||
      !['approved', 'rejected'].includes(decision) ||
      !note || note.length > 255
    ) {
      return { ok: false, code: 'INVALID_INPUT' }
    }

    const driverTimezone = sequelize.options.dialectOptions?.timezone
    if (
      sequelize.options.timezone !== '+00:00' ||
      (driverTimezone !== undefined && driverTimezone !== '+00:00')
    ) {
      return { ok: false, code: 'UTC_REQUIRED' }
    }

    const whereAttend = { id: attendId, StudentId: studentId }
    const target = await Attend.findOne({
      where: whereAttend,
      attributes: ['CalendarId']
    })
    if (!target) return { ok: false, code: 'LEAVE_UNAVAILABLE' }

    return sequelize.transaction(async transaction => {
      await lockScheduleWrites(sequelize, transaction)
      const locked = { transaction, lock: transaction.LOCK.UPDATE }

      // 與正式出帳共用學生鎖，讓同一位學生的審核和出帳依序處理。
      const student = await Student.findByPk(studentId, { ...locked, attributes: ['id'] })
      if (!student) return { ok: false, code: 'LEAVE_UNAVAILABLE' }

      const calendar = await Calendar.findOne({
        ...locked,
        where: {
          id: target.CalendarId,
          sessionKind: REGULAR,
          status: { [Op.in]: [COURSE_SESSION_STATUS.SCHEDULED, COURSE_SESSION_STATUS.COMPLETED] },
          startAt: { [Op.gte]: range.from, [Op.lt]: range.until },
          endAt: { [Op.lte]: new Date() }
        }
      })

      if (
        !calendar || isStandaloneMakeup(calendar) || !(calendar.startAt instanceof Date) ||
        !(calendar.endAt instanceof Date) || !(calendar.startAt < calendar.endAt)
      ) {
        return { ok: false, code: 'LEAVE_UNAVAILABLE' }
      }

      const attend = await Attend.findOne({
        ...locked,
        where: { ...whereAttend, CalendarId: calendar.id }
      })

      if (
        !attend || attend.status !== ATTEND_STATUS.EXCUSED ||
        !isVersion(attend.version) ||
        typeof attend.reason !== 'string' || !attend.reason.trim()
      ) {
        return { ok: false, code: 'LEAVE_UNAVAILABLE' }
      }

      if (attend.version !== attendVersion) {
        return { ok: false, code: 'ATTEND_CHANGED' }
      }

      const compensation = await readCompensation({ MakeupLesson, TuitionLeaveReview, TuitionBillItem }, attend, transaction)
      const latest = compensation.review
      if (decision === 'approved' && compensation.makeupReserved) return { ok: false, code: 'MAKEUP_RESERVED' }
      if (compensation.credit && (decision !== 'approved' || latest?.attendVersion !== attendVersion || latest.decision !== decision || latest.reason !== note)) return { ok: false, code: 'LEAVE_CREDIT_ALREADY_IN_USE' }

      if ((latest?.id ?? 0) !== reviewId) {
        return { ok: false, code: 'REVIEW_CHANGED' }
      }

      if (
        latest?.attendVersion === attendVersion &&
        latest.decision === decision && latest.reason === note
      ) {
        return { ok: true, changed: false }
      }

      const course = await Course.findByPk(calendar.CourseId, locked)
      if (Number(course?.isActive) !== 1) return { ok: false, code: 'LEAVE_UNAVAILABLE' }

      await TuitionLeaveReview.create({
        AttendId: attend.id,
        attendVersion,
        decision,
        reason: note,
        reviewedBy: actorId
      }, { transaction })

      return { ok: true, changed: true }
    })
  }

  async function findPreviousMonthLeaveBillSource({ studentId, attendId, billingMonth } = {}, transaction) {
    const range = previousMonthWindow(billingMonth)
    const isId = value => Number.isSafeInteger(value) && value > 0

    if (!range || ![studentId, attendId].every(isId)) {
      return { ok: false, code: 'INVALID_INPUT' }
    }

    const attend = await Attend.findOne({
      attributes: ['id', 'CalendarId', 'version'],
      where: { id: attendId, StudentId: studentId, status: ATTEND_STATUS.EXCUSED },
      raw: true,
      transaction
    })

    if (
      !attend || !isId(attend.CalendarId) ||
      !Number.isSafeInteger(attend.version) || attend.version < 0
    ) {
      return { ok: false, code: 'LEAVE_UNAVAILABLE' }
    }

    const compensation = await readCompensation({ MakeupLesson, TuitionLeaveReview, TuitionBillItem }, attend, transaction)
    if (compensation.makeupReserved) return { ok: false, code: 'MAKEUP_RESERVED' }
    const review = compensation.review

    if (review?.decision !== 'approved' || review.attendVersion !== attend.version) {
      return { ok: false, code: 'LEAVE_NOT_APPROVED' }
    }

    const calendar = await Calendar.findByPk(attend.CalendarId, {
      attributes: ['CourseId', 'sessionKind','status','startAt','endAt'],
      raw: true,
      transaction
    })
    if (isStandaloneMakeup(calendar) || !isId(calendar?.CourseId) || calendar.status !== COURSE_SESSION_STATUS.COMPLETED ||
        !(calendar.startAt instanceof Date) || !(calendar.endAt instanceof Date) ||
        !(calendar.startAt < calendar.endAt) || !(calendar.startAt < range.until) || calendar.endAt > new Date()) {
      return { ok: false, code: 'LEAVE_UNAVAILABLE' }
    }

    const bills = await TuitionBill.findAll({
      attributes: ['id', 'status','billingMonth'],
      where: {
        StudentId: studentId,
        billingMonth: { [Op.lt]:billingMonth },
        status: { [Op.in]: [TUITION_BILL_STATUS.DRAFT, TUITION_BILL_STATUS.ISSUED] }
      },
      raw: true,
      transaction
    })
    if (bills.length === 0) return { ok: false, code: 'SOURCE_BILL_NOT_FOUND' }

    const billsById = new Map(bills.map(bill => [bill.id, bill]))
    const items = await TuitionBillItem.findAll({
      attributes: ['id', 'TuitionBillId', 'CourseId', 'quantity', 'unitPrice', 'sourceSnapshot'],
      where: {
        TuitionBillId: { [Op.in]: [...billsById.keys()] },
        CourseId: calendar.CourseId,
        kind: TUITION_BILL_ITEM_KIND.COURSE_FEE
      },
      raw: true,
      transaction
    })

    const issuedMatches = []
    const draftMatches = []
    let issuedNeedsReview = false
    let draftNeedsReview = false
    for (const item of items) {
      const issued = billsById.get(item.TuitionBillId).status === TUITION_BILL_STATUS.ISSUED
      const snapshot = item.sourceSnapshot
      if (snapshot?.billingType === COURSE_TYPES.MONTHLY) continue
      const ids = Array.isArray(snapshot?.calendars)
        ? snapshot.calendars.map(lesson => lesson?.calendarId)
        : null

      if (
        snapshot?.billingType !== COURSE_TYPES.PER_LESSON || !ids ||
        ids.length !== item.quantity || snapshot.billableCount !== item.quantity ||
        !ids.every(isId) || new Set(ids).size !== ids.length ||
        !Number.isSafeInteger(item.unitPrice) || item.unitPrice < 0
      ) {
        if (issued) issuedNeedsReview = true
        else draftNeedsReview = true
      } else if (ids.includes(attend.CalendarId)) {
        (issued ? issuedMatches : draftMatches).push(item)
      }
    }

    const matches = issuedMatches.length > 0 ? issuedMatches : draftMatches
    if (matches.length > 1) return { ok: false, code: 'SOURCE_ITEM_AMBIGUOUS' }
    if (issuedNeedsReview || (issuedMatches.length === 0 && draftNeedsReview)) {
      return { ok: false, code: 'SOURCE_SNAPSHOT_UNCONFIRMED' }
    }
    if (matches.length === 0) return { ok: false, code: 'SOURCE_ITEM_NOT_FOUND' }

    const [item] = matches
    const bill = billsById.get(item.TuitionBillId)
    return {
      ok: true,
      source: {
        billingMonth: bill.billingMonth,
        billId: bill.id,
        billStatus: bill.status,
        billItemId: item.id,
        courseId: item.CourseId,
        calendarId: attend.CalendarId,
        originalUnitPrice: item.unitPrice
      }
    }
  }

  async function getPreviousMonthLeaveCreditCandidate({
    studentId, attendId, billingMonth
  } = {}, transaction) {
    const result = await findPreviousMonthLeaveBillSource({
      studentId,
      attendId,
      billingMonth
    }, transaction)
    if (!result.ok) return result

    const { source } = result

    if (source.billStatus !== TUITION_BILL_STATUS.ISSUED) {
      return { ok: false, code: 'BILL_NOT_ISSUED' }
    }

    if (source.originalUnitPrice === 0) {
      return { ok: false, code: 'SOURCE_LESSON_HAS_NO_CHARGE' }
    }

    const existingCredit = await TuitionBillItem.findOne({
      attributes: ['id', 'TuitionBillId'],
      where: { ActiveLeaveAttendId: attendId },
      raw: true,
      transaction
    })

    if (existingCredit) {
      return {
        ok: false,
        code: 'LEAVE_CREDIT_ALREADY_IN_USE',
        usedByBillId: existingCredit.TuitionBillId,
        usedByBillItemId: existingCredit.id
      }
    }

    const payment = await getTuitionBillPaymentStatus(source.billId, transaction)
    if (!payment.ok) return payment

    if (!payment.isFullyPaid) {
      return {
        ok: false,
        code: 'SOURCE_BILL_NOT_FULLY_PAID',
        billId: source.billId,
        paidAmount: payment.paidAmount,
        remainingAmount: payment.remainingAmount
      }
    }

    if (await hasTuitionBillRefund(source.billId, transaction)) {
      return { ok: false, code: 'SOURCE_BILL_HAS_REFUND' }
    }

    return {
      ok: true,
      candidate: {
        studentId,
        attendId,
        targetBillingMonth: billingMonth,
        source,
        amount: source.originalUnitPrice
      }
    }
  }

  async function addLeaveCreditToDraft({ billId, attendId, billVersion } = {}) {
    const isId = n => Number.isSafeInteger(n) && n > 0

    if (
      ![billId, attendId].every(isId) ||
      !Number.isSafeInteger(billVersion) || billVersion < 0 ||
      billVersion >= MAX_TUITION_BILL_VERSION
    ) {
      return { ok: false, code: 'INVALID_INPUT' }
    }

    const info = await TuitionBill.findByPk(billId, {
      attributes: ['id', 'StudentId', 'billingMonth', 'status','isExtraSupplement'],
      raw: true
    })
    if (!info) return { ok: false, code: 'BILL_NOT_FOUND' }
    if (info.status !== TUITION_BILL_STATUS.DRAFT) return { ok: false, code: 'BILL_NOT_DRAFT' }
    if (info.isExtraSupplement) return {ok:false,code:'EXTRA_ONLY_BILL'}

    const input = {
      studentId: info.StudentId,
      attendId,
      billingMonth: info.billingMonth
    }

    const preview = await getPreviousMonthLeaveCreditCandidate(input)
    if (!preview.ok) return preview
    const sourceBillId = preview.candidate.source.billId

    try {
      return await sequelize.transaction(async transaction => {
        await lockScheduleWrites(sequelize, transaction)
        const locked = { transaction, lock: transaction.LOCK.UPDATE }

        const student = await Student.findByPk(info.StudentId, { ...locked, attributes: ['id'] })
        if (!student) return { ok: false, code: 'LEAVE_UNAVAILABLE' }
        const attend = await Attend.findOne({
          ...locked,
          attributes: ['id'],
          where: { id: attendId, StudentId: info.StudentId }
        })
        if (!attend) return { ok: false, code: 'LEAVE_UNAVAILABLE' }

        const sourceBill = await TuitionBill.findByPk(sourceBillId, locked)
        if (sourceBill?.status !== TUITION_BILL_STATUS.ISSUED) {
          return { ok: false, code: 'BILL_NOT_ISSUED' }
        }

        const bill = await TuitionBill.findByPk(billId, locked)
        if (!bill) return { ok: false, code: 'BILL_NOT_FOUND' }
        if (bill.status !== TUITION_BILL_STATUS.DRAFT) return { ok: false, code: 'BILL_NOT_DRAFT' }
        if (bill.isExtraSupplement) return {ok:false,code:'EXTRA_ONLY_BILL'}

        if (
          bill.version !== billVersion || bill.StudentId !== info.StudentId ||
          bill.billingMonth !== info.billingMonth
        ) {
          return { ok: false, code: 'BILL_VERSION_CONFLICT' }
        }

        const checked = await getPreviousMonthLeaveCreditCandidate(input, transaction)
        if (!checked.ok) return checked
        if (checked.candidate.source.billId !== sourceBillId) {
          return { ok: false, code: 'CREDIT_SOURCE_CHANGED' }
        }

        if (bill.SupplementCourseId != null &&
            checked.candidate.source.courseId !== bill.SupplementCourseId) {
          return { ok: false, code: 'LEAVE_CREDIT_COURSE_MISMATCH' }
        }

        const itemData = buildLeaveCreditBillItem({
          draftBillId: bill.id,
          candidate: checked.candidate
        })

        if (!Number.isSafeInteger(bill.totalAmount) || bill.totalAmount < 0) {
          return { ok: false, code: 'INVALID_BILL_AMOUNT' }
        }

        const totalAmount = bill.totalAmount + itemData.amount
        if (totalAmount > MAX_TUITION_BILL_ITEM_AMOUNT) return { ok: false, code: 'INVALID_BILL_AMOUNT' }
        if (totalAmount < 0) {
          return { ok: false, code: 'CREDIT_EXCEEDS_DRAFT_TOTAL' }
        }

        const item = await TuitionBillItem.create(itemData, { transaction })
        const version = bill.version + 1
        await bill.update({ totalAmount, version }, { transaction })

        return { ok: true, billId: bill.id, billItemId: item.id, totalAmount, version }
      })
    } catch (error) {
      if (error instanceof UniqueConstraintError) {
        const existing = await TuitionBillItem.findOne({
          attributes: ['id', 'TuitionBillId'],
          where: { ActiveLeaveAttendId: attendId },
          raw: true
        })
        if (!existing) throw error

        return {
          ok: false,
          code: 'LEAVE_CREDIT_ALREADY_IN_USE',
          usedByBillId: existing.TuitionBillId,
          usedByBillItemId: existing.id
        }
      }

      if (error instanceof ValidationError) {
        return {
          ok: false,
          code: 'LEAVE_CREDIT_VALIDATION_FAILED',
          fields: [...new Set(error.errors.map(item => item.path).filter(Boolean))]
        }
      }

      throw error
    }
  }

  async function getDraftLeaveCreditOptions(bill, { leaveData, transaction } = {}) {
    if (bill.status !== TUITION_BILL_STATUS.DRAFT || bill.isExtraSupplement) return null

    if (!Number.isSafeInteger(bill.totalAmount) || bill.totalAmount < 0) {
      return { ok: false, code: 'INVALID_BILL_AMOUNT' }
    }

    const studentId = bill.StudentId
    const billingMonth = bill.billingMonth
    const reviews = leaveData ?? await getPreviousMonthLeaveReviews({
      studentId, billingMonth, courseId: bill.SupplementCourseId ?? undefined
    }, transaction)

    if (!reviews) return { ok: false, code: 'INVALID_INPUT' }
    if (reviews.timezoneError) return { ok: false, code: 'UTC_REQUIRED' }

    const options = []
    const blocked = []

    for (const row of reviews.rows) {
      if (row.reviewDecision !== 'approved') continue

      const display = {
        attendId: row.attendId,
        courseName: row.courseName,
        courseNo: row.courseNo,
        classAtText: row.classAtText,
        leaveReason: row.leaveReason
      }

      const result = await getPreviousMonthLeaveCreditCandidate({
        studentId,
        attendId: row.attendId,
        billingMonth
      }, transaction)

      if (!result.ok) {
        blocked.push({
          ...display,
          code: result.code,
          usedByBillId: result.usedByBillId ?? null,
          remainingAmount: result.remainingAmount ?? null
        })
        continue
      }

      const { candidate } = result
      if (candidate.amount > bill.totalAmount) {
        blocked.push({ ...display, code: 'CREDIT_EXCEEDS_DRAFT_TOTAL' })
        continue
      }

      options.push({
        ...display,
        attendVersion: row.attendVersion,
        reviewId: row.reviewId,
        amount: candidate.amount,
        sourceBillId: candidate.source.billId,
        sourceBillItemId: candidate.source.billItemId
      })
    }

    const optionSnapshot = options.map(({ attendId, attendVersion, reviewId, amount, sourceBillId, sourceBillItemId }) => ({
      attendId, attendVersion, reviewId, amount, sourceBillId, sourceBillItemId
    })).sort((a, b) => a.attendId - b.attendId)
    const optionKey = optionSnapshot.length > 0
      ? createHash('sha256').update(JSON.stringify(optionSnapshot)).digest('hex')
      : null

    return { ok: true, reviewMonth: reviews.reviewMonth, options, blocked, optionSnapshot, optionKey }
  }

  function buildLeaveCreditBillItem({ draftBillId, candidate }) {
    const { attendId, source } = candidate
    const unitPrice = source.originalUnitPrice

    if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0 || unitPrice > MAX_TUITION_BILL_ITEM_AMOUNT) {
      throw new RangeError('請假折抵金額超出可儲存範圍。')
    }

    return {
      TuitionBillId: draftBillId,
      CourseId: source.courseId,
      ExtraFeeId: null,
      kind: TUITION_BILL_ITEM_KIND.LEAVE_CREDIT,
      descriptionSnapshot: source.billingMonth + ' 請假折抵',
      quantity: 1,
      unitPrice,
      amount: -unitPrice,
      reason: '以前月份已核准的請假',
      ActiveLeaveAttendId: attendId,
      sourceSnapshot: {
        attendId,
        calendarId: source.calendarId,
        sourceBillId: source.billId,
        sourceBillItemId: source.billItemId,
        sourceBillingMonth: source.billingMonth,
        originalUnitPrice: unitPrice
      }
    }
  }

  return { getPreviousMonthLeaveReviews, recordPreviousMonthLeaveReview, findPreviousMonthLeaveBillSource, addLeaveCreditToDraft, getDraftLeaveCreditOptions }
}

module.exports = { createTuitionLeaveService, previousMonthWindow }
