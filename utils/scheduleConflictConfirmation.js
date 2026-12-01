const { digestOrderedRequest, isWritableVersion } = require('./writeRequest')
function confirmationKey({ courseId, teacherId, classroomId, slots, editing, conflicts, workforce = [] }) {
  return digestOrderedRequest([courseId, teacherId, classroomId,
    slots.map(s => [s.startAt.toISOString(), s.endAt.toISOString(), s.content]),
    editing ? [editing.id, editing.version] : null,
    conflicts.map(c => [c.studentId, c.calendarId, c.version, c.start, c.end, c.requested]), ...(workforce.length ? [workforce.map(w=>[w.date,w.code,w.evidence])] : [])])
}
function confirmationAccepted(expected, supplied, reason, actorId) {
  return typeof expected === 'string' && expected === supplied &&
    typeof reason === 'string' && reason.trim().length > 0 && reason.trim().length <= 255 &&
    !/[\x00-\x1f\x7f]/.test(reason) && Number.isSafeInteger(actorId) && actorId > 0 && actorId <= 2147483647
}
function validEdit(edit) {
  return edit == null || (Number.isInteger(edit.id) && edit.id > 0 && edit.id <= 2147483647 && isWritableVersion(edit.version, 2147483647))
}
module.exports = { confirmationKey, confirmationAccepted, validEdit }
