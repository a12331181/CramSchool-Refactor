const { isEnabled, isEffectiveAdmin, validSessionIdentity, matchesSessionIdentity } = require('../utils/accountLifecycle')
const { currentMemberships } = require('./currentEnrollmentRules')
const STUDENT_STATUS = require('../constants/studentStatus')

async function lockStudentActor(User, transaction, { actorId, actorSessionVersion } = {}) {
  const identity = { id: actorId, version: actorSessionVersion }
  if (!validSessionIdentity(identity)) return null
  const actor = await User.findByPk(actorId, { attributes: ['id','isActive','isAdmin','sessionVersion'], transaction, lock: transaction.LOCK.UPDATE, raw: true })
  return matchesSessionIdentity(actor, identity) ? actor : null
}

async function canWriteTeachingNote({ Teacher, Course, Enrollment }, actor, student, transaction, now = new Date()) {
  if (isEffectiveAdmin(actor)) return true
  if (!isEnabled(actor) || student.status !== STUDENT_STATUS.ACTIVE) return false
  const locked = { transaction, lock: transaction.LOCK.UPDATE, raw: true }
  const teachers = await Teacher.findAll({ ...locked, attributes: ['id'], where: { UserId: actor.id }, limit: 2 })
  if (teachers.length !== 1) return false
  const courses = await Course.findAll({ ...locked, attributes: ['id'], where: { TeacherId: teachers[0].id, isActive: true } })
  if (!courses.length) return false
  const ids = courses.map(course => course.id)
  const periods = await Enrollment.findAll({ ...locked, where: { StudentId: student.id, CourseId: ids } })
  return currentMemberships(periods.filter(row => row.StudentId === student.id && ids.includes(row.CourseId)), now).some(row => row.status === 'active')
}
module.exports = { lockStudentActor, canWriteTeachingNote }
