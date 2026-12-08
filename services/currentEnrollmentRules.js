// Current membership is stricter than historical session eligibility.
const STATUS = require('../constants/enrollmentStatus')
const { enrollmentPeriod, getConfirmedSessionEnrollment, candidateEnrollments } = require('./courseSessionEnrollmentRules')
function currentMembership(rows, now) {
  const active = rows.filter(row => row.status === STATUS.ACTIVE)
  if (rows.some(row => enrollmentPeriod(row).invalid || (row.status === STATUS.ACTIVE && (row.endsOn != null || row.endsAt != null)))) return { state: 'review' }
  const confirmed = getConfirmedSessionEnrollment(rows, now)
  if (active.length === 0) return candidateEnrollments(rows,now).length ? { state: 'review' } : { state: 'none' }
  return active.length === 1 && confirmed === active[0] ? { state: 'active', enrollment: confirmed } : { state: 'review' }
}
function currentMemberships(rows, now = new Date()) {
  const groups = new Map()
  for (const row of rows) {
    const key = `${row.StudentId}:${row.CourseId}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return [...groups.values()].map(group => currentMembership(group, now)).filter(result => result.state === 'active').map(result => result.enrollment)
}
// Historical labels must not declare malformed or overlapping intervals settled.
// Date-only legacy boundaries are used only for comparison, never persisted.
function historicalMembershipStates(rows, now = new Date()) {
  const states = new Map(), groups = new Map()
  for (const row of rows) {
    const {start,end,invalid} = enrollmentPeriod(row)
    states.set(row.id, !invalid && row.status===STATUS.ENDED && end.at<=now ? 'ended' : 'review')
    if (invalid || (row.status===STATUS.ACTIVE && end.at)) continue
    const a=start.at.getTime(), b=end.at?.getTime() ?? Infinity
    if (a===b) continue
    const key=`${row.StudentId}:${row.CourseId}`
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key).push({id:row.id,a,b})
  }
  for (const group of groups.values()) {
    let furthest=null
    for (const row of group.sort((a,b)=>a.a-b.a||b.b-a.b)) {
      if (furthest && row.a<furthest.b) {
        states.set(furthest.id,'review'); states.set(row.id,'review')
      }
      if (!furthest || row.b>furthest.b) furthest=row
    }
  }
  return states
}
module.exports = { currentMembership, currentMemberships, historicalMembershipStates }
