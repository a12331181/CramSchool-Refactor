// 帳號權限、啟停及教師人事變更共用同一筆鎖，避免最後管理員競態。
const { isEnabled, isEffectiveAdmin, canChangeAccount, nextSessionVersion, readReason } = require('../utils/accountLifecycle')
const TEACHER_STATUS = require('../constants/teacherStatus')

async function lockAccountWrites(sequelize, transaction) {
  const [rows] = await sequelize.query('SELECT id FROM AccountWrites WHERE id = 1 FOR UPDATE', { transaction })
  if (rows.length !== 1) throw Error('AccountWrites lock missing')
}

function createAccountLifecycleService({ User, Teacher, AuditLog, sequelize, Op, Transaction }) {
  async function withAccountWrite(actorId, targetId, operation) {
    return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async transaction => {
      await lockAccountWrites(sequelize, transaction)
      const users = await User.findAll({
        attributes: ['id', 'isAdmin', 'isActive', 'sessionVersion'],
        where: { [Op.or]: [{ isAdmin: true }, { id: { [Op.in]: [actorId, targetId] } }] },
        order: [['id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE
      })
      if (!users.some(user => user.id === actorId && isEffectiveAdmin(user))) return { ok: false, code: 'FORBIDDEN' }
      const target = users.find(user => user.id === targetId)
      if (!target) return { ok: false, code: 'USER_NOT_FOUND' }
      return operation({ target, users, transaction })
    })
  }

  async function changeAccount({ actorId, userId, field, value, reason }) {
    if (!['isAdmin', 'isActive'].includes(field) || typeof value !== 'boolean') return { ok: false, code: 'INVALID_INPUT' }
    reason = readReason(reason)
    if (!reason) return { ok: false, code: 'REASON_REQUIRED' }
    return withAccountWrite(actorId, userId, async ({ target, users, transaction }) => {
      if (Boolean(target[field]) === value) return { ok: true }
      // 已停用帳號必須先恢復合法登入資格，再提升權限。
      if (field === 'isAdmin' && value && !isEnabled(target)) return { ok: false, code: 'ACCOUNT_DISABLED' }
      if (field === 'isActive' && value && await Teacher.findOne({
        where: { UserId: userId, status: TEACHER_STATUS.LEFT }, attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE
      })) return { ok: false, code: 'TEACHER_LEFT' }
      const updates = { [field]: value }
      if (!canChangeAccount(target, users, updates)) return { ok: false, code: 'LAST_ADMIN' }
      const before = { [field]: target[field], sessionVersion: target.sessionVersion }
      const after = { ...updates, sessionVersion: nextSessionVersion(target) }
      await target.update(after, { transaction })
      await AuditLog.create({ actorId, entityType: 'User', entityId: userId,
        action: field === 'isAdmin' ? 'role_change' : 'activation_change', before, after, reason }, { transaction })
      return { ok: true }
    })
  }

  async function updateTeacher({ actorId, teacherId, updates, reason }) {
    const found = await Teacher.findByPk(teacherId, { attributes: ['id', 'UserId'] })
    if (!found) return { ok: false, code: 'TEACHER_NOT_FOUND' }
    return withAccountWrite(actorId, found.UserId, async ({ target, users, transaction }) => {
      const teacher = await Teacher.findByPk(teacherId, { transaction, lock: transaction.LOCK.UPDATE })
      if (!teacher || teacher.UserId !== target.id) return { ok: false, code: 'TEACHER_NOT_FOUND' }
      const statusChanged = teacher.status !== updates.status
      if (statusChanged && !readReason(reason)) return { ok: false, code: 'REASON_REQUIRED' }
      // 離職必須停用。回任或留停不自動啟用；管理員另行確認。
      const deactivate = updates.status === TEACHER_STATUS.LEFT && isEnabled(target)
      if (deactivate && !canChangeAccount(target, users, { isActive: false })) return { ok: false, code: 'LAST_ADMIN' }
      const before = { status: teacher.status, isActive: target.isActive, sessionVersion: target.sessionVersion }
      await teacher.update(updates, { transaction })
      if (statusChanged || deactivate) {
        const accountUpdates = { sessionVersion: nextSessionVersion(target) }
        if (deactivate) accountUpdates.isActive = false
        await target.update(accountUpdates, { transaction })
        await AuditLog.create({ actorId, entityType: 'Teacher', entityId: teacherId,
          action: 'employment_change', before,
          after: { status: teacher.status, isActive: target.isActive, sessionVersion: target.sessionVersion },
          reason: readReason(reason) ?? '離職帳號停用' }, { transaction })
      }
      return { ok: true }
    })
  }

  return { changeAccount, updateTeacher }
}

module.exports = { createAccountLifecycleService, lockAccountWrites }
