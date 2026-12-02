// 純草稿計價、折扣與快照比較規則；資料庫與出帳交易仍由 tuitionBillService 負責。
const { MAX_COURSE_PRICE } = require('../constants/courseOptions')
const { MAX_TUITION_BILL_ITEM_AMOUNT, MAX_UNSIGNED_INT } = require('../constants/tuitionBillLimits')
const TUITION_BILL_ITEM_KIND = require('../constants/tuitionBillItemKind')
const { DRAFT_NON_BLOCKING_REVIEW_CODES } = require('../constants/tuitionDraftReview')

function buildDraftCourseFeeItems(preview) {
  if (!preview.ok) return preview

  const blockedItems = preview.reviewItems.filter(item =>
    !DRAFT_NON_BLOCKING_REVIEW_CODES.has(item.code)
  )

  if (blockedItems.length > 0) {
    return {
      ok: false,
      code: 'DRAFT_REQUIRES_REVIEW',
      reviewItems: blockedItems
    }
  }

  if (preview.courses.length === 0) {
    return { ok: false, code: 'NO_COURSES_IN_BILLING_MONTH' }
  }

  const items = []
  let totalAmount = 0

  for (const entry of preview.courses) {
    const { course, quantity, unitPrice, baseAmount } = entry

    if (
      typeof course.name !== 'string' ||
      !course.name.trim() ||
      course.name.trim().length > 255
    ) {
      return { ok: false, code: 'COURSE_NAME_UNCONFIRMED', courseId: course.id }
    }

    if (
      ![quantity, unitPrice, baseAmount].every(value =>
        Number.isSafeInteger(value) && value >= 0
      ) ||
      quantity > MAX_UNSIGNED_INT ||
      unitPrice > MAX_COURSE_PRICE ||
      baseAmount > MAX_TUITION_BILL_ITEM_AMOUNT ||
      baseAmount !== quantity * unitPrice
    ) {
      return { ok: false, code: 'INVALID_AMOUNT', courseId: course.id }
    }

    totalAmount += baseAmount

    if (totalAmount > MAX_TUITION_BILL_ITEM_AMOUNT) {
      return { ok: false, code: 'INVALID_AMOUNT' }
    }

    items.push({
      CourseId: course.id,
      kind: TUITION_BILL_ITEM_KIND.COURSE_FEE,
      descriptionSnapshot: course.name.trim(),
      quantity,
      unitPrice,
      amount: baseAmount,
      sourceSnapshot: {
        billingType: course.type,
        billableCount: entry.billableCount,
        calendars: entry.calendars.map(calendar => ({
          calendarId: calendar.id,
          enrollmentId: calendar.enrollmentId,
          ...(calendar.sessionGrantId && { sessionGrantId: calendar.sessionGrantId }),
          startAt: calendar.startAt.toISOString(),
          endAt: calendar.endAt.toISOString(),
          status: calendar.status
        })),
        reviewItems: preview.reviewItems.filter(item => item.courseId === course.id)
      }
    })
  }

  return { ok: true, items, totalAmount }
}

function readTuitionBillDiscount(items) {
  const discounts = items.filter(item => item.kind === TUITION_BILL_ITEM_KIND.DISCOUNT)
  const invalid = discounts.some(item =>
    item.quantity !== 1 ||
    !Number.isSafeInteger(item.unitPrice) || item.unitPrice < 1 || item.unitPrice > MAX_TUITION_BILL_ITEM_AMOUNT ||
    item.amount !== -item.unitPrice ||
    item.CourseId != null || item.ExtraFeeId != null || item.ActiveLeaveAttendId != null ||
    typeof item.reason !== 'string' || !item.reason.trim() || item.reason.length > 255
  )
  if (discounts.length > 1 || invalid) {
    return { ok: false, code: 'DISCOUNT_REQUIRES_REVIEW' }
  }
  return { ok: true, item: discounts[0] ?? null }
}

function hasMatchingDraftCourseFees(items, courses) {
  const savedByCourse = new Map()

  for (const item of items) {
    if (item.kind !== TUITION_BILL_ITEM_KIND.COURSE_FEE) continue
    if (savedByCourse.has(item.CourseId)) return false
    savedByCourse.set(item.CourseId, item)
  }

  if (savedByCourse.size === 0 || savedByCourse.size !== courses.length) {
    return false
  }

  return courses.every(entry => {
    const saved = savedByCourse.get(entry.course.id)
    const snapshot = saved?.sourceSnapshot

    if (
      !saved ||
      typeof entry.course.name !== 'string' ||
      saved.descriptionSnapshot !== entry.course.name.trim() ||
      saved.quantity !== entry.quantity ||
      saved.unitPrice !== entry.unitPrice ||
      saved.amount !== entry.baseAmount ||
      snapshot?.billingType !== entry.course.type ||
      snapshot.billableCount !== entry.billableCount ||
      !Array.isArray(snapshot.calendars) ||
      snapshot.calendars.length !== entry.calendars.length
    ) {
      return false
    }

    // 計費堂次依開始時間及 ID 排序；已排定改為已完成不影響原定堂次。
    return snapshot.calendars.every((calendar, index) => {
      const latest = entry.calendars[index]
      return calendar?.calendarId === latest.id &&
        calendar.enrollmentId === latest.enrollmentId &&
        (calendar.sessionGrantId ?? null) === (latest.sessionGrantId ?? null) &&
        new Date(calendar.startAt).getTime() === latest.startAt.getTime() &&
        new Date(calendar.endAt).getTime() === latest.endAt.getTime()
    })
  })
}

module.exports = { buildDraftCourseFeeItems, readTuitionBillDiscount, hasMatchingDraftCourseFees }
