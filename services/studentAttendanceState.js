// Student history / lifecycle preview classification. Never rewrites attendance or billing.
const { validInstant } = require('./courseSessionEnrollmentRules')
const { ATTENDANCE_MARGIN_MS } = require('../policies/sessionAccess')
const marked = new Set(['present','excused','absent'])
const labels = Object.freeze({review:'待核對',not_started:'尚未開始',in_progress:'授課中',unmarked:'待點名',present:'出席',excused:'請假',absent:'曠課',cancelled:'課堂已取消'})
function classifyStudentAttendance(session, records, confirmed, now) {
  if (session.status === 'cancelled') return 'cancelled'
  if (!validInstant(session.startAt) || !validInstant(session.endAt) || session.startAt >= session.endAt || !['scheduled','completed'].includes(session.status) || !confirmed) return 'review'
  const attend=records[0]
  if (records.length>1 || (attend && (attend.EnrollmentId!==confirmed.id || (!marked.has(attend.status) && attend.status!=='unmarked')))) return 'review'
  if (session.status==='completed' && session.endAt.getTime()>now) return 'review'
  if (session.startAt.getTime()>now) return 'not_started'
  if (attend && marked.has(attend.status)) return attend.status
  return session.endAt.getTime()>now ? 'in_progress' : 'unmarked'
}
// Attendance writers allow corrections through the inclusive end+30 minute boundary.
function isOverdueAttendance(session,status,now) {
  return status==='unmarked' && validInstant(session.endAt) && now>session.endAt.getTime()+ATTENDANCE_MARGIN_MS
}
module.exports={classifyStudentAttendance,isOverdueAttendance,studentAttendanceLabels:labels}
