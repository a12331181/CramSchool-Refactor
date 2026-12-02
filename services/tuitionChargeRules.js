// 來源身份與金額分離：零元課程也需要唯一來源。月費不依堂數重複計價。
const { COURSE_TYPES } = require('../constants/courseOptions')
const { getTaipeiMonthRange } = require('../utils/date')
const KIND = require('../constants/tuitionBillItemKind')
const isId = value => Number.isSafeInteger(value) && value > 0

function readCourseCharge(item, billingMonth) {
  const snapshot = item.sourceSnapshot
  if (!isId(item.CourseId) || !getTaipeiMonthRange(billingMonth) ||
      !Array.isArray(snapshot?.calendars) || !Number.isSafeInteger(item.quantity) || item.quantity < 0 ||
      snapshot.billableCount !== snapshot.calendars.length) return null
  const calendarIds = snapshot.calendars.map(calendar => calendar?.calendarId)
  if (!calendarIds.every(isId) || new Set(calendarIds).size !== calendarIds.length) return null
  const type = snapshot.billingType
  if (type === COURSE_TYPES.MONTHLY && item.quantity === 1) {
    return { type, calendarIds, keys: [`month:${billingMonth}:${item.CourseId}`] }
  }
  if (type === COURSE_TYPES.PER_LESSON && item.quantity === calendarIds.length) {
    return { type, calendarIds, keys: calendarIds.map(id => `session:${id}`) }
  }
  return null
}

function excludeIssuedCourseFees(preview, issuedFees) {
  if (!preview.ok) return preview
  const byCourse = new Map(), keyOwners = new Map(), uncertain = new Set()
  const bySession = new Map()
  for (const item of issuedFees) {
    if (!isId(item.CourseId)) return { ok: false, code: 'ISSUED_COURSE_FEES_REQUIRE_REVIEW' }
    const month = item.TuitionBill?.billingMonth
    const charge = readCourseCharge(item, month)
    if (!charge) { uncertain.add(item.CourseId); continue }
    const record = { ...charge, month, courseId: item.CourseId }
    const prior = byCourse.get(item.CourseId) ?? []
    prior.push(record)
    byCourse.set(item.CourseId, prior)
    for (const key of charge.keys) {
      if (keyOwners.has(key)) { uncertain.add(item.CourseId); uncertain.add(keyOwners.get(key)) }
      keyOwners.set(key, item.CourseId)
    }
    for (const id of charge.calendarIds) {
      const sources = bySession.get(id) ?? []
      sources.push(record)
      bySession.set(id, sources)
    }
  }
  const courses = [], reviewItems = [...preview.reviewItems]
  for (const entry of preview.courses) {
    const { id: courseId, type } = entry.course
    const prior = (byCourse.get(courseId) ?? []).filter(row => row.month === preview.billingMonth)
    const ids = entry.calendars.map(calendar => calendar.id)
    const block = () => reviewItems.push({ courseId, code: 'ISSUED_COURSE_FEES_REQUIRE_REVIEW' })
    if (uncertain.has(courseId) || !ids.every(isId) || new Set(ids).size !== ids.length ||
        prior.some(row => row.type !== type)) { block(); continue }
    // 依堂場次跨月移動、跨班或改計費方式後，不能無聲地再收一次。
    const conflict = ids.some(id => (bySession.get(id) ?? []).some(row =>
      row.courseId !== courseId ||
      (row.type !== type) ||
      (type === COURSE_TYPES.PER_LESSON && row.month !== preview.billingMonth)))
    if (conflict) { block(); continue }
    if (type === COURSE_TYPES.MONTHLY && prior.length) continue
    if (type !== COURSE_TYPES.PER_LESSON || !prior.length) { courses.push(entry); continue }
    const covered = new Set(prior.flatMap(row => row.calendarIds))
    const calendars = entry.calendars.filter(lesson => !covered.has(lesson.id))
    if (!calendars.length) continue
    const quantity = calendars.length
    courses.push({ ...entry, calendars, billableCount: quantity, quantity, baseAmount: quantity * entry.unitPrice })
  }
  return { ...preview, courses, reviewItems, baseSubtotal: courses.length ? courses.reduce((sum, entry) => sum + entry.baseAmount, 0) : null }
}

function buildCourseClaims(bill, items) {
  if (!isId(bill.id) || !isId(bill.StudentId)) return null
  const rows = [], keys = new Set()
  for (const item of items) {
    if (item.kind !== KIND.COURSE_FEE) continue
    const charge = readCourseCharge(item, bill.billingMonth)
    if (!charge || !isId(item.id)) return null
    for (const sourceKey of charge.keys) {
      if (keys.has(sourceKey)) return null
      keys.add(sourceKey)
      rows.push({ StudentId: bill.StudentId, TuitionBillId: bill.id, TuitionBillItemId: item.id, sourceKey })
    }
  }
  return rows
}
module.exports = { readCourseCharge, excludeIssuedCourseFees, buildCourseClaims }
