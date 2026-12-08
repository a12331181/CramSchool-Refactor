// Student history / lifecycle preview classification. Never rewrites attendance or billing.
const { validInstant, candidateEnrollments, getConfirmedSessionEnrollment } = require('./courseSessionEnrollmentRules')
const { ATTENDANCE_MARGIN_MS, validSession } = require('../policies/sessionAccess')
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
// Today's regular roster: use the same student-level evidence as history.
// The caller supplies projected enrollment grants; makeup attempts are counted separately.
function summarizeRegularAttendance(session,enrollments,attendance,now,targetMakeups=[]) {
  const counts={marked:0,pending:0,overdue:0,review:0,inProgress:0,notStarted:0}
  if(session.sessionKind==='standalone_makeup'||session.status==='cancelled') return counts
  const group=rows=>{const map=new Map();for(const row of rows){if(!map.has(row.StudentId))map.set(row.StudentId,[]);map.get(row.StudentId).push(row)}return map}
  const expected=group(candidateEnrollments(enrollments,session.startAt)), recorded=group(attendance)
  for(const id of new Set([...expected.keys(),...recorded.keys()])) {
    const confirmed=getConfirmedSessionEnrollment(expected.get(id)||[],session.startAt)
    const duplicateRole=targetMakeups.some(m=>m.Attend?.StudentId===id)
    const state=validSession(session)&&!duplicateRole?classifyStudentAttendance(session,recorded.get(id)||[],confirmed,now):'review'
    if(marked.has(state))counts.marked++
    else if(state==='unmarked'){counts.pending++;if(isOverdueAttendance(session,state,now))counts.overdue++}
    else if(state==='review')counts.review++
    else if(state==='in_progress')counts.inProgress++
    else if(state==='not_started')counts.notStarted++
  }
  return counts
}
module.exports={classifyStudentAttendance,isOverdueAttendance,summarizeRegularAttendance,studentAttendanceLabels:labels}
