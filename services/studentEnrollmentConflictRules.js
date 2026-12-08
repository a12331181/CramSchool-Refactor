const { overlaps } = require('../utils/scheduleInterval')
const { getSessionEnrollmentState, validInstant } = require('./courseSessionEnrollmentRules')
const { isStandaloneMakeup } = require('../utils/sessionKind')
const { mergeSessionGrants } = require('./sessionEnrollmentGrantRules')
const { getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')
const live = row => ['scheduled','completed'].includes(row.status)
const valid = row => validInstant(row.startAt) && validInstant(row.endAt) && row.startAt < row.endAt
// Past legacy dates are not guessed into real instants. Future/undated relevant rows require review.
function unresolved(row, now) {
  if (row.status === 'cancelled') return false
  if (valid(row)) return !live(row) && row.endAt > now
  if (validInstant(row.startAt) && row.startAt >= now) return true
  if (validInstant(row.endAt) && row.endAt <= now) return false
  if (validInstant(row.startAt) || validInstant(row.endAt)) return true
  return typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date >= getTaipeiDate(now)
}
function evaluateEnrollmentConflicts({ courseId, now, sessions, periods, grants = [], makeupIds = [], attendanceIds = [] }) {
  const makeup = new Set(makeupIds)
  const attendance = new Set(attendanceIds)
  const relevant = row => attendance.has(row.id) || makeup.has(row.id) || (!isStandaloneMakeup(row) && (row.CourseId === courseId || periods.some(p => p.CourseId === row.CourseId && (p.status === 'active' || p.endsAt > now || p.endsOn >= getTaipeiDate(now))) || grants.some(g => g.CalendarId === row.id)))
  const review = sessions.filter(row => relevant(row) && unresolved(row, now)).map(row=>row.id)
  const slots = sessions.filter(row=>row.CourseId===courseId && !isStandaloneMakeup(row) && live(row) && valid(row) && row.startAt>=now)
  // An existing attendance row in a requested future class must be reconciled,
  // not treated as a new ordinary enrollment. Other attendance-linked classes
  // conservatively occupy time even when the original period is missing.
  for (const slot of slots) if (attendance.has(slot.id) && !review.includes(slot.id)) review.push(slot.id)
  const occupied = sessions.filter(row=>live(row) && valid(row) && row.endAt>now && (attendance.has(row.id) || makeup.has(row.id) || (!isStandaloneMakeup(row) && mergeSessionGrants(periods.filter(p=>p.CourseId===row.CourseId), grants,row).some(p=>getSessionEnrollmentState(p,row.startAt)!=='outside'))))
  const conflicts = []
  for (let i=0;i<slots.length;i++) {
    const slot=slots[i]
    for (const other of [...slots.slice(i+1),...occupied]) {
      if ((slot.id!==other.id && overlaps(slot,other)) || (slot.id===other.id && makeup.has(slot.id))) {
        if (!conflicts.some(c=>c.requestedId===slot.id && c.calendarId===other.id)) conflicts.push({requestedId:slot.id,calendarId:other.id,courseId:other.CourseId,course:other.Course?.name || `課程 #${other.CourseId ?? '獨立補課'}`,start:formatTaipeiDateTime(other.startAt),end:formatTaipeiDateTime(other.endAt),requested:formatTaipeiDateTime(slot.startAt)})
      }
    }
  }
  return { review, conflicts, scheduledCount: slots.length }
}
module.exports = { evaluateEnrollmentConflicts }
