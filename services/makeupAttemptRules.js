// 呼叫端持有 ScheduleWrites；歷史已完成但無出席證據者不可自動補造。
const { isWritableVersion } = require('../utils/writeRequest')
const { isMakeupSource } = require('./makeupEligibility')
const { validSession } = require('../policies/sessionAccess')
const statuses = ['present','excused','absent']
const positiveId = v => Number.isSafeInteger(v) && v > 0
const validVersion = v => isWritableVersion(v, 2147483647)
function validEvidence(lesson, attempt, source, target) {
  return Boolean(lesson && lesson.state === 'scheduled' && source && isMakeupSource({unexcusedApproved:lesson.unexcusedApproved,Attend:source}) &&
    positiveId(lesson.id) && positiveId(source.id) && positiveId(source.StudentId) && positiveId(target?.id) && lesson.AttendId === source.id && validSession(target) && target.status === 'scheduled' && lesson.TargetCalendarId === target.id &&
    validVersion(lesson.version) && validVersion(source.version) && validVersion(target.version) && attempt &&
    attempt.state === 'assigned' && Number(attempt.activeMarker) === 1 && attempt.MakeupLessonId === lesson.id && attempt.CalendarId === target.id &&
    attempt.StudentId === source.StudentId && attempt.assignmentVersion === lesson.version && attempt.attendVersion === source.version &&
    attempt.calendarVersion === target.version && validVersion(attempt.version))
}
function attemptData(lesson, source, target, provenance) {
  return { MakeupLessonId: lesson.id, CalendarId: target.id, StudentId: source.StudentId, assignmentVersion: lesson.version,
    attendVersion: source.version, calendarVersion: target.version, provenance, state:'assigned', activeMarker:1, version:0 }
}
function outcome(attempt) {
  if (!statuses.includes(attempt?.attendanceStatus) || !Number.isSafeInteger(attempt.recordedBy) || attempt.recordedBy < 1 ||
      !(attempt.recordedAt instanceof Date) || !Number.isFinite(attempt.recordedAt.getTime()) ||
      (attempt.attendanceStatus === 'excused' && !attempt.attendanceReason?.trim())) return null
  return attempt.attendanceStatus === 'present' ? { attemptState:'completed', lessonState:'completed', activeMarker:1 } : { attemptState:'missed', lessonState:'pending', activeMarker:null }
}
// 舊完成事件以原本的 assignmentVersion + 1 為結案版本；更正後保存新的確切版本。
function resolutionVersion(attempt) {
  return attempt?.resolutionVersion ?? (attempt?.assignmentVersion + 1)
}
function validResolvedEvidence(lesson, attempt, source, target) {
  const result = outcome(attempt)
  return Boolean(result && lesson && source && positiveId(source.id) && positiveId(source.StudentId) &&
    lesson.AttendId === source.id && isMakeupSource({unexcusedApproved:lesson.unexcusedApproved,Attend:source}) &&
    validSession(target) && target.status === 'completed' && attempt.MakeupLessonId === lesson.id &&
    attempt.CalendarId === target.id && attempt.StudentId === source.StudentId && attempt.attendVersion === source.version &&
    attempt.calendarVersion === target.version && validVersion(lesson.version) && validVersion(attempt.version) &&
    validVersion(attempt.assignmentVersion) && resolutionVersion(attempt) === lesson.version &&
    resolutionVersion(attempt) > attempt.assignmentVersion && attempt.state === result.attemptState &&
    attempt.activeMarker === result.activeMarker && lesson.state === result.lessonState &&
    (result.activeMarker === 1 ? lesson.TargetCalendarId === target.id : lesson.TargetCalendarId == null))
}
async function getActiveAttempt(MakeupAttempt, lesson, transaction) {
  return MakeupAttempt.findOne({ where:{MakeupLessonId:lesson.id,activeMarker:1}, transaction, lock:transaction.LOCK.UPDATE })
}
module.exports = { validEvidence, attemptData, outcome, getActiveAttempt, validVersion, statuses, validResolvedEvidence, resolutionVersion }
