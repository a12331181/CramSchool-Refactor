// 一位學生在同一物理場次最多一種已確認的出席資格。歷史歧義不自行認列。
const { candidateEnrollments, getConfirmedSessionEnrollment } = require('./courseSessionEnrollmentRules')
const { isMakeupSource } = require('./makeupEligibility')
const positiveId = id => Number.isSafeInteger(id) && id > 0

function resolveSessionRoster({ enrollments = [], attends = [], makeups = [], startAt }) {
  const byStudent = new Map()
  const entry = id => {
    if (!byStudent.has(id)) byStudent.set(id, { studentId: id, candidates: [], attends: [], makeups: [] })
    return byStudent.get(id)
  }
  let orphanCount = 0
  for (const row of candidateEnrollments(enrollments, startAt)) {
    if (!positiveId(row.StudentId)) { orphanCount++; continue }
    entry(row.StudentId).candidates.push(row)
  }
  for (const row of attends) {
    if (!positiveId(row.StudentId)) { orphanCount++; continue }
    entry(row.StudentId).attends.push(row)
  }
  for (const row of makeups) {
    if (!positiveId(row.Attend?.StudentId)) { orphanCount++; continue }
    entry(row.Attend.StudentId).makeups.push(row)
  }
  const entries = [...byStudent.values()].map(row => {
    const formalEnrollment = getConfirmedSessionEnrollment(row.candidates, startAt)
    const attend = row.attends[0]
    const formalCandidate = row.candidates.length > 0 || row.attends.length > 0
    const formalReview = formalCandidate && (!formalEnrollment || row.attends.length > 1 || Boolean(attend && attend.EnrollmentId !== formalEnrollment.id))
    const duplicateRole = formalCandidate && row.makeups.length > 0
    const makeupReview = row.makeups.length > 1 || row.makeups.some(m => !positiveId(m.AttendId) || !isMakeupSource(m) || !['scheduled', 'completed'].includes(m.state)) || duplicateRole
    return { ...row, formalEnrollment, attend, formalCandidate, formalReview, makeupReview, duplicateRole,
      needsReview: formalReview || makeupReview, canMarkFormal: Boolean(formalEnrollment && !formalReview && !duplicateRole) }
  })
  return { entries, orphanCount }
}

async function loadSessionMakeups({ MakeupLesson, Attend }, calendarId, Op, transaction) {
  if (!calendarId) return []
  return MakeupLesson.findAll({
    attributes: ['id', 'AttendId', 'TargetCalendarId', 'state', 'version', 'unexcusedApproved'],
    where: { TargetCalendarId: calendarId, state: { [Op.in]: ['scheduled', 'completed'] } },
    include: [{ model: Attend, attributes: ['id', 'StudentId', 'status'], required: false }],
    raw: true, nest: true, transaction
  })
}
module.exports = { resolveSessionRoster, loadSessionMakeups }
