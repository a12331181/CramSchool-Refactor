const { runWriteTransaction } = require('../utils/writeTransaction')
const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { isEffectiveAdmin, readReason } = require('../utils/accountLifecycle')
const { validId, validatePolicy } = require('../utils/workPolicy')
const { getTaipeiDate } = require('../utils/date')
const STATUS = require('../constants/teacherStatus')
function createWorkPolicyService({ sequelize, Teacher, User, TeacherWorkPolicy, AuditLog, now = () => new Date() }) {
  async function list(teacherId) {
    if (!validId(teacherId)) return null
    const teacher = await Teacher.findByPk(teacherId, { attributes: ['id', 'name', 'status'], raw: true })
    if (!teacher) return null
    const policies = await TeacherWorkPolicy.findAll({ where: { TeacherId: teacherId }, order: [['effectiveOn', 'DESC']], raw: true })
    return { teacher, policies }
  }
  async function append({ teacherId, actorId, sessionVersion, expectedLatestId, effectiveOn, mode, lateTolerance, earlyTolerance, reason }) {
    reason = readReason(reason)
    if (![teacherId, actorId, sessionVersion].every(validId) || !(expectedLatestId === 0 || validId(expectedLatestId)) || !reason) return { ok: false, code: 'INVALID_POLICY' }
    return runWriteTransaction(sequelize, {}, async transaction => {
      // 與排課/班表共用鎖，帳號先於教師取得列鎖。
      await lockScheduleWrites(sequelize, transaction)
      const locked = { transaction, lock: transaction.LOCK.UPDATE }
      const actor = await User.findByPk(actorId, { ...locked, attributes: ['id', 'isActive', 'isAdmin', 'sessionVersion'] })
      if (!isEffectiveAdmin(actor) || actor.sessionVersion !== sessionVersion) return { ok: false, code: 'FORBIDDEN' }
      const teacher = await Teacher.findByPk(teacherId, locked)
      if (!teacher || ![STATUS.ACTIVE, STATUS.ON_LEAVE].includes(teacher.status)) return { ok: false, code: 'TEACHER_UNAVAILABLE' }
      const latest = await TeacherWorkPolicy.findOne({ ...locked, where: { TeacherId: teacherId }, order: [['effectiveOn', 'DESC']] })
      if ((latest?.id ?? 0) !== expectedLatestId) return { ok: false, code: 'POLICY_CHANGED' }
      const values = { TeacherId: teacherId, effectiveOn, mode, lateTolerance, earlyTolerance, createdBy: actorId, createdAt: now() }
      const code = validatePolicy(values, getTaipeiDate(values.createdAt), latest)
      if (code) return { ok: false, code }
      const policy = await TeacherWorkPolicy.create(values, { transaction })
      await AuditLog.create({ actorId, entityType: 'TeacherWorkPolicy', entityId: policy.id, action: 'append', before: latest ? { id: latest.id, effectiveOn: latest.effectiveOn, mode: latest.mode, lateTolerance: latest.lateTolerance, earlyTolerance: latest.earlyTolerance } : null, after: { TeacherId: teacherId, effectiveOn, mode, lateTolerance, earlyTolerance }, reason }, { transaction })
      return { ok: true, id: policy.id }
    })
  }
  return { list, append }
}
module.exports = { createWorkPolicyService }
