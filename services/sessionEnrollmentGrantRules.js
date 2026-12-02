const { getCandidateEnrollmentWhere, ENROLLMENT_PERIOD_FIELDS, validInstant, getMonthEnrollmentState } = require('./courseSessionEnrollmentRules')
const { getTaipeiDate, getTaipeiMonthRange } = require('../utils/date')
const { isStandaloneMakeup } = require('../utils/sessionKind')
const isId = id => Number.isSafeInteger(id) && id > 0
const sameInstant = (a, b) => validInstant(a) && validInstant(b) && a.getTime() === b.getTime()

function validGrant(grant, calendar) {
  const enrollment = grant.Enrollment
  const month = validInstant(calendar.startAt) && getTaipeiMonthRange(getTaipeiDate(calendar.startAt).slice(0, 7))
  return Boolean(isId(grant.id) && isId(grant.StudentId) && isId(grant.EnrollmentId) && isId(grant.CourseId) &&
    grant.CalendarId === calendar.id && grant.CourseId === calendar.CourseId && grant.calendarVersion === calendar.version &&
    sameInstant(grant.startAt, calendar.startAt) && sameInstant(grant.endAt, calendar.endAt) && enrollment &&
    enrollment.id === grant.EnrollmentId && enrollment.StudentId === grant.StudentId && enrollment.CourseId === grant.CourseId &&
    month && getMonthEnrollmentState(enrollment, month) === 'in_month')
}
// 只在指定場次投影現有選課；資料庫原始起訖時間及狀態不改寫。歧義一律留待核對。
function mergeSessionGrants(rows, grants, calendar) {
  if (!calendar || isStandaloneMakeup(calendar) || !['scheduled','completed'].includes(calendar.status)) return rows
  const result = [...rows]
  for (const grant of grants.filter(g => g.CalendarId === calendar.id)) {
    const i = result.findIndex(row => row.id === grant.EnrollmentId && row.StudentId === grant.StudentId)
    const projected = validGrant(grant, calendar)
      ? { ...grant.Enrollment, sessionGrantId: grant.id, sessionGrantStartAt: calendar.startAt }
      : { id: grant.EnrollmentId, StudentId: grant.StudentId, CourseId: calendar.CourseId, sessionGrantReview: true }
    if (i < 0) result.push(projected)
    else result[i] = projected
  }
  return result
}
async function loadSessionGrantRows({ SessionEnrollmentGrant, Enrollment }, Op, calendarIds, { studentId, transaction } = {}) {
  if (!calendarIds.length) return []
  return SessionEnrollmentGrant.findAll({
    where: { CalendarId: { [Op.in]: [...new Set(calendarIds)] }, ...(studentId !== undefined && { StudentId: studentId }) },
    include: [{ model: Enrollment, attributes: ['id','StudentId','CourseId',...ENROLLMENT_PERIOD_FIELDS], required:false }],
    raw:true, nest:true, transaction
  })
}
async function loadSessionEnrollments(models, Op, calendar, { studentId, transaction, lock } = {}) {
  if (isStandaloneMakeup(calendar)) return []
  const rows = await models.Enrollment.findAll({
    attributes: ['id','StudentId','CourseId',...ENROLLMENT_PERIOD_FIELDS],
    where: { CourseId:calendar.CourseId, ...(studentId !== undefined && { StudentId:studentId }), ...getCandidateEnrollmentWhere(calendar.startAt,Op) },
    raw:true, transaction, ...(lock && { lock })
  })
  const grants = calendar.id ? await loadSessionGrantRows(models, Op, [calendar.id], { studentId, transaction }) : []
  return mergeSessionGrants(rows, grants, calendar)
}
module.exports = { validGrant, mergeSessionGrants, loadSessionGrantRows, loadSessionEnrollments }
