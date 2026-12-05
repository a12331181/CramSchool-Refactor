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
module.exports = { currentMembership, currentMemberships }
