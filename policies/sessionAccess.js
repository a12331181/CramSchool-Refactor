// 班級負責權與實際授課權分離；個資權限比歷史點名名單更短。
const STATUS = require('../constants/courseSessionStatus')
const { validInstant } = require('../services/courseSessionEnrollmentRules')
const ATTENDANCE_MARGIN_MS = 30 * 60000
const STUDENT_ACCESS_LEAD_MS = 24 * 60 * 60000

function validSession(session) {
  return Boolean(session && Number.isSafeInteger(session.TeacherId) && session.TeacherId > 0 &&
    validInstant(session.startAt) && validInstant(session.endAt) && session.startAt < session.endAt)
}

function isActualTeacher(viewer, session) {
  return Boolean(Number.isSafeInteger(viewer?.teacherId) && viewer.teacherId > 0 && viewer.teacherId === session?.TeacherId)
}

function hasSessionPersonalAccess(viewer, session, now = new Date()) {
  return validInstant(now) && validSession(session) && isActualTeacher(viewer, session) &&
    session.status === STATUS.SCHEDULED && now.getTime() >= session.startAt.getTime() - STUDENT_ACCESS_LEAD_MS &&
    now.getTime() < session.endAt.getTime() + ATTENDANCE_MARGIN_MS
}

// Historic roster is a session record, not a live student profile. Future or
// cancelled assignments cannot disclose student names via a direct roster URL.
function canReadSessionRoster(viewer, session, now = new Date()) {
  if (!validSession(session) || !validInstant(now)) return false
  if (viewer?.isAdmin) return true
  if (!isActualTeacher(viewer, session)) return false
  if (session.status === STATUS.COMPLETED) return now >= session.endAt
  return session.status === STATUS.SCHEDULED && now.getTime() >= session.startAt.getTime() - STUDENT_ACCESS_LEAD_MS
}

function attendancePermissions(viewer, session, courseActive, now = new Date()) {
  const denied = { canCreate: false, canUpdate: false, lateReasonRequired: false }
  if (!viewer || !validInstant(now) || !validSession(session) || Number(courseActive) !== 1 ||
      (!viewer.isAdmin && !isActualTeacher(viewer, session))) return denied
  if (session.status === STATUS.COMPLETED) return viewer.isAdmin
    ? { ...denied, canUpdate: true } : denied
  if (session.status !== STATUS.SCHEDULED) return denied
  const instant = now.getTime()
  if (instant < session.startAt.getTime() - ATTENDANCE_MARGIN_MS) return denied
  if (instant <= session.endAt.getTime() + ATTENDANCE_MARGIN_MS) return { canCreate: true, canUpdate: true, lateReasonRequired: false }
  // 待點名的舊場次只能由管理員補登並記錄原因；教師逾期唯讀。
  return viewer.isAdmin ? { canCreate: true, canUpdate: true, lateReasonRequired: true } : denied
}

function canEditScheduledSession(session, now = new Date()) {
  return validSession(session) && validInstant(now) && session.status === STATUS.SCHEDULED && now < session.startAt
}

function canCompleteScheduledSession(session, now = new Date()) {
  return validSession(session) && validInstant(now) && session.status === STATUS.SCHEDULED &&
    now.getTime() >= session.endAt.getTime() + ATTENDANCE_MARGIN_MS
}

module.exports = { ATTENDANCE_MARGIN_MS, STUDENT_ACCESS_LEAD_MS, canReadSessionRoster, canCompleteScheduledSession, validSession, isActualTeacher, hasSessionPersonalAccess, attendancePermissions, canEditScheduledSession }
