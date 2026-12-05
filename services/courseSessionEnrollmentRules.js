// 日期制舊資料沿用原半開區間；新資料使用實際時間，不推測舊時間。
const ENROLLMENT_STATUS = require('../constants/enrollmentStatus')
const { getTaipeiDate, isTaipeiDateKey, parseTaipeiDateTime } = require('../utils/date')
const ENROLLMENT_PERIOD_FIELDS = Object.freeze(['startsOn', 'endsOn', 'startsAt', 'endsAt', 'status'])
const validInstant = value => value instanceof Date && Number.isFinite(value.getTime())
const validStatus = status => Object.values(ENROLLMENT_STATUS).includes(status)

function assertEnrollmentUtc(sequelize) {
  const options = sequelize.options
  if (options?.timezone !== '+00:00' || (options.dialectOptions?.timezone !== undefined && options.dialectOptions.timezone !== '+00:00')) {
    throw new Error('UTC database timezone required for enrollment effective times.')
  }
}

function boundary(day, instant) {
  if (instant != null) {
    if (!validInstant(instant) || !isTaipeiDateKey(day) || getTaipeiDate(instant) !== day) return { invalid: true }
    return { at: instant, precise: true }
  }
  if (day == null) return { at: null }
  if (!isTaipeiDateKey(day)) return { invalid: true }
  // 僅用於既有日期區間的比較，不將午夜寫入資料庫或視為真實操作時間。
  return { at: parseTaipeiDateTime(`${day}T00:00`), precise: false }
}

function enrollmentPeriod(row) {
  const start = boundary(row.startsOn, row.startsAt)
  const end = boundary(row.endsOn, row.endsAt)
  const invalid = !validStatus(row.status) || start.invalid || end.invalid || !start.at ||
    (row.status === ENROLLMENT_STATUS.ENDED && !end.at) ||
    (start.at && end.at && start.at > end.at)
  return { start, end, invalid: Boolean(invalid) }
}

function getSessionEnrollmentState(row, session) {
  if (row.sessionGrantReview) return 'review'
  if (row.sessionGrantId != null && validInstant(session) && validInstant(row.sessionGrantStartAt) &&
      session.getTime() === row.sessionGrantStartAt.getTime()) return 'eligible'
  if (!validStatus(row.status)) return 'outside'
  const { start, end, invalid } = enrollmentPeriod(row)
  const exact = validInstant(session)
  if (!exact && !isTaipeiDateKey(session)) return 'review'
  const day = exact ? getTaipeiDate(session) : session
  if (start.invalid || end.invalid || (start.at && end.at && start.at > end.at)) return 'review'
  // 日期制舊場次沒有時間，遇到精確邊界的當日不推測是否有效。
  if (exact) {
    if ((start.at && start.at > session) || (end.at && end.at <= session)) return 'outside'
  } else {
    if ((start.at && row.startsOn > day) || (end.at && (row.endsOn < day || (!end.precise && row.endsOn === day)))) return 'outside'
    if ((start.precise && row.startsOn === day) || (end.precise && row.endsOn === day)) return 'review'
  }
  if (invalid) return 'review'
  return 'eligible'
}

function getCandidateEnrollmentWhere(session, Op = require('sequelize').Op) {
  const day = validInstant(session) ? getTaipeiDate(session) : session
  // SQL 只縮小日期範圍；結束當日仍可能有有效場次，必須再經共同規則過濾。
  return {
    status: { [Op.in]: [ENROLLMENT_STATUS.ACTIVE, ENROLLMENT_STATUS.ENDED] },
    [Op.and]: [
      { [Op.or]: [{ startsOn: null }, { startsOn: { [Op.lte]: day } }] },
      { [Op.or]: [{ endsOn: null }, { endsOn: { [Op.gte]: day } }] }
    ]
  }
}

function candidateEnrollments(rows, session) {
  return rows.filter(row => getSessionEnrollmentState(row, session) !== 'outside')
}

function isConfirmedSessionEnrollment(row, session) {
  return getSessionEnrollmentState(row, session) === 'eligible'
}

function getConfirmedSessionEnrollment(rows, session) {
  const candidates = candidateEnrollments(rows, session)
  return candidates.length === 1 && isConfirmedSessionEnrollment(candidates[0], session) ? candidates[0] : null
}

function getMonthEnrollmentState(row, range) {
  const { start, end, invalid } = enrollmentPeriod(row)
  if (start.invalid || end.invalid || (start.at && end.at && start.at > end.at)) return 'requires_review'
  if (start.at && end.at && start.at.getTime() === end.at.getTime()) return 'outside_month'
  if ((start.at && start.at >= range.nextMonthStartAt) || (end.at && end.at <= range.monthStartAt)) return 'outside_month'
  return invalid ? 'requires_review' : 'in_month'
}

module.exports = { ENROLLMENT_PERIOD_FIELDS, getCandidateEnrollmentWhere, candidateEnrollments, getSessionEnrollmentState,
  isConfirmedSessionEnrollment, getConfirmedSessionEnrollment, getMonthEnrollmentState, validInstant, assertEnrollmentUtc, enrollmentPeriod }
