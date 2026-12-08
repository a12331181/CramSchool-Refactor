// Student filters narrow the teacher's schedule scope; they never replace it.
// A current owner pair grants class context. A session-only pair grants exactly
// the recorded calendar, not all sessions in the course or the student's other classes.
function canReadTimetableSession(scope, row, { mode, studentId, viewScope = 'teaching' } = {}) {
  if (!scope || !row) return false
  if (scope.admin) return true
  if (!scope.teacherId) return false
  if (studentId !== undefined) {
    const pairs = [...(scope.pairs || []),...(scope.leftMakeupPairs || [])].filter(p => p.StudentId === studentId && p.CourseId === row.CourseId)
    const owned = pairs.some(p => p.access === 'owner')
    const assigned = row.TeacherId === scope.teacherId && row.startAt instanceof Date && row.endAt instanceof Date && row.startAt < row.endAt && pairs.some(p => p.access === 'session' && p.calendarId === row.id && (!p.retainedMakeup || row.status==='scheduled'))
    // Ownership is current, and historical date-only rows cannot prove an actual assignment.
    if (viewScope === 'classes') return owned && (scope.activeOwnedCourseIds || []).includes(row.CourseId)
    if (viewScope !== 'teaching') return false
    const actual = row.TeacherId === scope.teacherId && row.startAt instanceof Date && row.endAt instanceof Date && row.startAt < row.endAt
    return actual && (owned || assigned)
  }
  if (mode === 'rooms') return true
  if (viewScope === 'classes') return (scope.activeOwnedCourseIds || []).includes(row.CourseId)
  return row.TeacherId === scope.teacherId
}
module.exports = { canReadTimetableSession }
