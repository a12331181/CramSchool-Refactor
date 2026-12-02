// 同一唯讀快照取得本月試算、正式帳單、未出帳費用和請假審核，避免頁面資料彼此不一致。
const { buildDraftCourseFeeItems } = require('./tuitionDraftRules')
const { excludeIssuedCourseFees } = require('./tuitionChargeRules')
const { DRAFT_NON_BLOCKING_REVIEW_CODES } = require('../constants/tuitionDraftReview')
const STATUS = require('../constants/tuitionBillStatus')

function buildMonthActions(preview, billsResult, issuedFees) {
  const adjusted = excludeIssuedCourseFees(preview, issuedFees)
  const rows = billsResult.ok ? billsResult.rows.filter(row=>row.status!==STATUS.VOID) : []
  const canCreateExtraSupplement = rows.some(row=>row.status===STATUS.ISSUED&&!row.isExtraSupplement) &&
    !rows.some(row=>row.status===STATUS.DRAFT&&row.isExtraSupplement)
  const unavailable = { adjusted, canCreateDraft: false, supplement: null, canCreateExtraSupplement }
  if (!adjusted.ok || !billsResult.ok) return unavailable
  const active = billsResult.rows.filter(row => row.status !== STATUS.VOID)
  const hasMain = active.some(row => row.SupplementCourseId == null && !row.isExtraSupplement)
  const hasIssued = active.some(row => row.status === STATUS.ISSUED && !row.isExtraSupplement)
  const supplementDrafts = new Set(active.filter(row => row.status === STATUS.DRAFT).map(row => row.SupplementCourseId))
  const blocking = adjusted.reviewItems.filter(row => !DRAFT_NON_BLOCKING_REVIEW_CODES.has(row.code))
  const globalReview = blocking.some(row => row.courseId == null)
  const canCreateDraft = !hasMain && buildDraftCourseFeeItems(adjusted).ok
  const supplement = hasIssued ? {
    ok: true,
    requiresReview: blocking.length > 0,
    options: adjusted.courses.filter(entry => entry.quantity > 0 && !globalReview &&
      !supplementDrafts.has(entry.course.id) &&
      buildDraftCourseFeeItems({ ...adjusted, courses: [entry], reviewItems: adjusted.reviewItems.filter(row => row.courseId == null || row.courseId === entry.course.id) }).ok)
  } : null
  return { adjusted, canCreateDraft, supplement, canCreateExtraSupplement }
}

function createMonthlyTuitionReader({ readTuitionSnapshot, getStudentTuitionPreview, getStudentTuitionBillsForMonth, getIssuedCourseFees, getPreviousMonthLeaveReviews }) {
  return input => readTuitionSnapshot(async transaction => {
    const result = await getStudentTuitionPreview(input, transaction)
    const billsResult = await getStudentTuitionBillsForMonth(input, transaction)
    const issuedFees = result.ok && billsResult.ok ? await getIssuedCourseFees(input, transaction) : []
    const actions = buildMonthActions(result, billsResult, issuedFees)
    const leaveData = result.ok ? await getPreviousMonthLeaveReviews(input, transaction) : null
    return { result, billsResult, leaveData, ...actions }
  })
}
module.exports = { buildMonthActions, createMonthlyTuitionReader }
