// All direct student references in the current schema. Indirect makeup records
// are reachable via Attend; payments/refunds via TuitionBill or TuitionPaymentGroup.
const references = Object.freeze([
  ['TuitionBill', 'HAS_TUITION_BILLS'], ['Attend', 'HAS_ATTENDANCE'],
  ['LegacyTuition', 'HAS_TUITION'], ['Enrollment', 'HAS_ENROLLMENTS'],
  ['SessionEnrollmentGrant', 'HAS_SESSION_GRANTS'], ['MakeupAttempt', 'HAS_MAKEUP_ATTEMPTS'],
  ['TuitionCourseClaim', 'HAS_COURSE_CLAIMS'], ['TuitionPaymentGroup', 'HAS_PAYMENT_GROUPS']
])
async function studentDeletionReasons(models, studentId, transaction) {
  const reasons = []
  for (const [model, reason] of references) {
    // Missing model is a deployment error, not permission to delete.
    if (!models[model]) throw new Error(`Missing student deletion guard: ${model}`)
    if (await models[model].findOne({ attributes:['id'], where:{ StudentId:studentId }, raw:true, ...(transaction ? {transaction, lock:transaction.LOCK.UPDATE} : {}) })) reasons.push(reason)
  }
  return reasons
}
module.exports = {studentDeletionReasons, references}
