const { MAX_STUDENT_NOTE_LENGTH } = require('../constants/studentInputLimits')
// Keep a record of all changed field names without duplicating raw personal data.
const clearFields = new Set(['status', 'grade', 'version'])
function studentAuditDiff(student, changes) {
  const fields = Object.keys(changes).filter(key => student[key] !== changes[key])
  const before = { fields }, after = { fields }
  for (const key of fields) {
    if (clearFields.has(key)) {
      before[key] = student[key] ?? null
      after[key] = changes[key] ?? null
    } else {
      before[key] = student[key] == null || student[key] === '' ? 'empty' : 'set'
      after[key] = changes[key] == null || changes[key] === '' ? 'empty' : 'set'
    }
  }
  return { before, after }
}
function normalizeStudentNote(value) {
  if (value === undefined) return { ok: true, value: undefined }
  if (value === null) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false }
  value = value.replace(/\r\n?/g, '\n')
  if (Array.from(value).length > MAX_STUDENT_NOTE_LENGTH || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) return { ok: false }
  return { ok: true, value: value.trim() || null }
}
module.exports = { studentAuditDiff, normalizeStudentNote }
