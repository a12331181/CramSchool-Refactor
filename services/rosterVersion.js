const { digestOrderedRequest } = require('../utils/writeRequest')
const { candidateEnrollments } = require('./courseSessionEnrollmentRules')

// 綁定實際場次與學生資格，不將點名結果放進首次重送的摘要；更正另有 attendVersion。
function rosterKey(calendar, studentId, enrollments, makeups) {
  const periods = candidateEnrollments(enrollments.filter(row => row.StudentId === studentId), calendar.startAt)
    .map(row => [row.id, row.status, row.startsOn ?? null, row.endsOn ?? null, row.startsAt ?? null, row.endsAt ?? null, row.sessionGrantId ?? null, row.sessionGrantReview ?? false])
    .sort((a, b) => a[0] - b[0])
  const assignments = makeups.filter(row => row.Attend?.StudentId === studentId)
    .map(row => [row.id, row.AttendId, row.state, row.version, row.unexcusedApproved ?? false, row.Attend.status])
    .sort((a,b) => a[0] - b[0])
  return digestOrderedRequest([calendar.id, calendar.CourseId, calendar.TeacherId, calendar.version, calendar.status,
    calendar.startAt, calendar.endAt, calendar.sessionKind ?? 'regular', studentId, periods, assignments])
}
module.exports = { rosterKey }
