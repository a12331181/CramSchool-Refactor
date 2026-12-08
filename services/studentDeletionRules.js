const STUDENT_STATUS = require('../constants/studentStatus')
// All direct student references in the current schema. Indirect makeup records
// are reachable via Attend; payments/refunds via TuitionBill or TuitionPaymentGroup.
const references = Object.freeze([
  ['TuitionBill', 'HAS_TUITION_BILLS'], ['Attend', 'HAS_ATTENDANCE'],
  ['LegacyTuition', 'HAS_TUITION'], ['Enrollment', 'HAS_ENROLLMENTS'],
  ['SessionEnrollmentGrant', 'HAS_SESSION_GRANTS'], ['MakeupAttempt', 'HAS_MAKEUP_ATTEMPTS'],
  ['TuitionCourseClaim', 'HAS_COURSE_CLAIMS'], ['TuitionPaymentGroup', 'HAS_PAYMENT_GROUPS']
])
async function studentDeletionReasons(models, studentId, transaction, status) {
  const reasons = []
  for (const [model, reason] of references) {
    // Missing model is a deployment error, not permission to delete.
    if (!models[model]) throw new Error(`Missing student deletion guard: ${model}`)
    if (await models[model].findOne({ attributes:['id'], where:{ StudentId:studentId }, raw:true, ...(transaction ? {transaction, lock:transaction.LOCK.UPDATE} : {}) })) reasons.push(reason)
  }
  // A student who has formally left or re-entered is not a pure mistaken registration.
  // Keep audit evidence even if there are no course or accounting relationships.
  const lock = transaction ? {transaction, lock:transaction.LOCK.UPDATE} : {}
  if (!models.AuditLog) throw new Error('Missing student lifecycle deletion guard')
  const lifecycle = await models.AuditLog.findOne({attributes:['id'],where:{entityType:'Student',entityId:studentId,action:['departure','reentry']},raw:true,...lock})
  if (lifecycle || Number(status) !== STUDENT_STATUS.ACTIVE) reasons.push('HAS_LIFECYCLE_HISTORY')
  return reasons
}
module.exports = {studentDeletionReasons, references}
