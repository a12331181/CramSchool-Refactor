// Read-only projections of formal attendance and its linked compensation evidence.
const { candidateEnrollments, getConfirmedSessionEnrollment, validInstant } = require('./courseSessionEnrollmentRules')
const { mergeSessionGrants } = require('./sessionEnrollmentGrantRules')
const { classifyStudentAttendance, isOverdueAttendance } = require('./studentAttendanceState')
const { validSession } = require('../policies/sessionAccess')
const { validResolvedEvidence } = require('./makeupAttemptRules')
const { getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')
const { LEAVE_CREDIT } = require('../constants/tuitionBillItemKind')
const marked = new Set(['present', 'excused', 'absent'])
const key = (courseId, studentId) => `${courseId}:${studentId}`
function index(items, field) {
  const result = new Map()
  for (const item of items) {
    const k = item[field]
    if (!result.has(k)) result.set(k, [])
    result.get(k).push(item)
  }
  return result
}
function buildRows({ sessions, enrollments, grants, attendance, makeups, attempts, targets, reviews, credits, targetMakeups = [], now = new Date() }) {
  const rows = []
  const byCourse = index(enrollments, 'CourseId'), byCalendar = index(attendance, 'CalendarId')
  const byAttend = index(makeups, 'AttendId'), byLesson = index(attempts, 'MakeupLessonId')
  const byReview = index(reviews, 'AttendId'), byCredit = index(credits, 'ActiveLeaveAttendId')
  const targetMap = new Map(targets.map(t => [t.id, t])), targetAssignments = index(targetMakeups, 'TargetCalendarId')
  for (const session of sessions) {
    if (session.sessionKind === 'standalone_makeup' || session.status === 'cancelled' || (validInstant(session.endAt) && session.endAt > now)) continue
    const day = validInstant(session.startAt) ? getTaipeiDate(session.startAt) : session.date
    const instant = session.startAt || day
    const expected = index(candidateEnrollments(mergeSessionGrants(byCourse.get(session.CourseId) || [], grants, session), instant), 'StudentId')
    const recorded = index(byCalendar.get(session.id) || [], 'StudentId')
    for (const studentId of new Set([...expected.keys(), ...recorded.keys()])) {
      const enrollment = getConfirmedSessionEnrollment(expected.get(studentId) || [], instant)
      const records = recorded.get(studentId) || [], a = records.length === 1 ? records[0] : null
      // Dates-only and ambiguous historical records remain visible but do not inflate the denominator.
      const duplicateRole = (targetAssignments.get(session.id) || []).some(m => m.Attend?.StudentId === studentId)
      const eligible = Boolean(enrollment && !duplicateRole && validSession(session) && ['scheduled', 'completed'].includes(session.status))
      const status = eligible ? classifyStudentAttendance(session, records, enrollment, now.getTime()) : 'review'
      const known = Boolean(eligible && session.status === 'completed' && marked.has(status))
      const awaitingCompletion = eligible && session.status === 'scheduled' && marked.has(status)
      const absent = known && a.status !== 'present'
      const lessons = a ? byAttend.get(a.id) || [] : [], lesson = lessons.length === 1 ? lessons[0] : null
      const lessonAttempts = lesson ? byLesson.get(lesson.id) || [] : []
      const validCompletions = absent && lesson?.state === 'completed' ? lessonAttempts.filter(attempt => {
        const target = targetMap.get(attempt.CalendarId)
        return attempt.state === 'completed' && attempt.attendanceStatus === 'present' && target?.startAt >= session.endAt && validResolvedEvidence(lesson, attempt, a, target)
      }) : []
      const review = a && (byReview.get(a.id) || []).slice().sort((x, y) => y.id - x.id)[0]
      const creditRows = a ? byCredit.get(a.id) || [] : []
      const issuedCreditEvidence = Boolean(absent && a.status === 'excused' && review?.decision === 'approved' && review.attendVersion === a.version && creditRows.length === 1 && creditRows[0].billStatus === 'issued' && creditRows[0].kind === LEAVE_CREDIT && creditRows[0].sourceSnapshot?.attendId === a.id && creditRows[0].sourceSnapshot?.calendarId === session.id)
      const conflict = Boolean(lessons.length > 1 || validCompletions.length > 1 || (lesson && lesson.state !== 'closed' && (creditRows.length || (review?.decision === 'approved' && review.attendVersion === a?.version))))
      const makeupComplete = !conflict && validCompletions.length === 1
      const issuedCredit = !conflict && issuedCreditEvidence
      const approvedReview = review?.decision === 'approved' && review.attendVersion === a?.version
      // A no-makeup decision is terminal only when it is not awaiting a separate credit.
      const otherClosed = Boolean(lesson?.state === 'closed' && !creditRows.length && !approvedReview)
      const closed = Boolean(absent && !conflict && (makeupComplete || issuedCredit || otherClosed))
      rows.push({ studentId, courseId: session.CourseId, calendarId: session.id, day, startAt: session.startAt,
        status, awaitingCompletion, overdueMark: isOverdueAttendance(session,status,now.getTime()), originalStatus: records.map(r => r.status ?? 'unknown').join(' / ') || null, known, eligible, absent, makeupComplete, issuedCredit, closed,
        compensationReview: Boolean(absent && (conflict || (lesson?.state === 'completed' && !makeupComplete))),
        makeupState: lesson?.state || null, attendId: a?.id || null,
        attempts: lessonAttempts.map(attempt => ({ id: attempt.id, calendarId: attempt.CalendarId, state: attempt.state,
          status: attempt.attendanceStatus, time: formatTaipeiDateTime(targetMap.get(attempt.CalendarId)?.startAt),
          confirmed: makeupComplete && validCompletions[0]?.id === attempt.id })) })
    }
  }
  return rows.sort((a, b) => String(a.day).localeCompare(String(b.day)) || (a.startAt?.getTime() || 0) - (b.startAt?.getTime() || 0) || a.calendarId - b.calendarId || a.studentId - b.studentId)
}
function summarize(rows) {
  const expected = rows.filter(r => r.eligible ?? r.known).length
  const known = rows.filter(r => r.known).length, absent = rows.filter(r => r.absent).length
  const present = rows.filter(r => r.known && r.status === 'present').length
  const excused = rows.filter(r => r.known && r.status === 'excused').length, unexcused = rows.filter(r => r.known && r.status === 'absent').length
  const makeup = rows.filter(r => r.makeupComplete).length, closed = rows.filter(r => r.closed).length
  const percent = (n, d) => d ? 100 * n / d : null
  const pendingMark = rows.filter(r=>r.eligible && r.status==='unmarked').length
  const overdueMark = rows.filter(r=>r.eligible && r.status==='unmarked' && r.overdueMark).length
  const awaitingCompletion = rows.filter(r=>r.eligible && r.awaitingCompletion).length
  return { expected, known, absent, present, excused, unexcused, makeup, closed, pendingMark, overdueMark, awaitingCompletion, review: expected - known - pendingMark - awaitingCompletion, unknown: rows.length - expected,
    absenceRate: percent(absent, known), presentRate: percent(present, known), excusedRate: percent(excused, known), unexcusedRate: percent(unexcused, known),
    learningRate: percent(present + makeup, known), compensationRate: percent(closed, absent), completenessRate: percent(known, expected) }
}
function groupSummary(rows, field, nameField) {
  return [...index(rows, field)].map(([id, group]) => ({ id, name: group[0][nameField], ...summarize(group) })).sort((a, b) => a.id - b.id)
}
const DEFAULT_ALERTS = Object.freeze({ threshold: 20, minimum: 5, streak: 2 })
function attendanceAlerts(rows, { history = rows, settings = DEFAULT_ALERTS } = {}) {
  const grouped = index(rows.map(row => ({ ...row, pair: key(row.courseId, row.studentId) })), 'pair')
  const all = index(history.map(row => ({ ...row, pair: key(row.courseId, row.studentId) })), 'pair')
  const alerts = []
  for (const [pair, group] of all) {
    const current = grouped.get(pair) || []
    const ordered = group.slice().sort((a, b) => String(a.day).localeCompare(String(b.day)) || (a.startAt?.getTime() || 0) - (b.startAt?.getTime() || 0) || a.calendarId - b.calendarId)
    const totals = summarize(current)
    let streak = 0
    for (const row of ordered) streak = row.known && row.status === 'absent' ? streak + 1 : 0
    const high = totals.known >= settings.minimum && totals.absent * 100 >= totals.known * settings.threshold
    const latest = ordered[ordered.length - 1]
    const consecutive = streak >= settings.streak
    if (high || consecutive) alerts.push({ studentId: latest.studentId, courseId: latest.courseId, studentName: latest.studentName, courseName: latest.courseName, high, maxStreak: streak, consecutive, lastDay: latest.day, ...totals })
  }
  return alerts
}
module.exports = { buildRows, summarize, key, groupSummary, attendanceAlerts, DEFAULT_ALERTS }
