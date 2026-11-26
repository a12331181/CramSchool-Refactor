// 一次性密碼重設：管理員發行/撤銷，持有有效連結者只能設定該帳號的新密碼。
const { hashToken, generateToken, tokenStatus, validNewPassword, RESET_MINUTES } = require('../utils/accountTokens')
const { isEnabled, isEffectiveAdmin, nextSessionVersion, readReason } = require('../utils/accountLifecycle')
const { lockAccountWrites } = require('./accountLifecycleService')

function createPasswordResetService({ User, PasswordResetToken, AuditLog, sequelize, Transaction, hashPassword, now = Date.now }) {
  function transactionForReset(operation) {
    return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async transaction => {
      await lockAccountWrites(sequelize, transaction)
      return operation(transaction)
    })
  }

  async function issueOrRevoke({ actorId, userId, reason, revoke = false }) {
    reason = readReason(reason)
    if (!reason) return { ok: false, code: 'REASON_REQUIRED' }
    return transactionForReset(async transaction => {
      const admin = await User.findByPk(actorId, { transaction, lock: transaction.LOCK.UPDATE })
      if (!isEffectiveAdmin(admin)) return { ok: false, code: 'FORBIDDEN' }
      const user = actorId === userId ? admin : await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE })
      if (!user) return { ok: false, code: 'USER_NOT_FOUND' }
      if (!revoke && !isEnabled(user)) return { ok: false, code: 'ACCOUNT_DISABLED' }
      if (revoke) {
        const row = await PasswordResetToken.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE })
        if (!row || tokenStatus(row, now()) !== 'active') return { ok: false, code: 'RESET_UNAVAILABLE' }
        await row.update({ revokedAt: new Date(now()) }, { transaction })
      } else {
        const { token, tokenHash } = generateToken()
        const expiresAt = new Date(now() + RESET_MINUTES * 60000)
        await PasswordResetToken.upsert({ UserId: userId, tokenHash, issuedVersion: user.sessionVersion,
          issuedByUserId: actorId, expiresAt, usedAt: null, revokedAt: null }, { transaction })
        await AuditLog.create({ actorId, entityType: 'User', entityId: userId, action: 'password_reset_issue',
          after: { expiresAt }, reason }, { transaction })
        return { ok: true, token, expiresAt }
      }
      await AuditLog.create({ actorId, entityType: 'User', entityId: userId, action: 'password_reset_revoke', reason }, { transaction })
      return { ok: true }
    })
  }

  async function findActive(token) {
    const tokenHash = hashToken(token)
    if (!tokenHash) return null
    const row = await PasswordResetToken.findOne({ where: { tokenHash }, attributes: ['UserId', 'issuedVersion', 'expiresAt', 'usedAt', 'revokedAt'] })
    if (tokenStatus(row, now()) !== 'active') return null
    const user = await User.findByPk(row.UserId, { attributes: ['id', 'isActive', 'sessionVersion'] })
    return isEnabled(user) && user.sessionVersion === row.issuedVersion ? { userId: user.id } : null
  }

  async function consume({ token, password }) {
    if (!validNewPassword(password)) return { ok: false, code: 'WEAK_PASSWORD' }
    const active = await findActive(token)
    if (!active) return { ok: false, code: 'RESET_UNAVAILABLE' }
    const passwordHash = await hashPassword(password)
    return transactionForReset(async transaction => {
      const user = await User.findByPk(active.userId, { transaction, lock: transaction.LOCK.UPDATE })
      const row = await PasswordResetToken.findByPk(active.userId, { transaction, lock: transaction.LOCK.UPDATE })
      if (!isEnabled(user) || tokenStatus(row, now()) !== 'active' || row.tokenHash !== hashToken(token) ||
          row.issuedVersion !== user.sessionVersion) return { ok: false, code: 'RESET_UNAVAILABLE' }
      const beforeVersion = user.sessionVersion
      const sessionVersion = nextSessionVersion(user)
      await user.update({ password: passwordHash, sessionVersion }, { transaction })
      await row.update({ usedAt: new Date(now()) }, { transaction })
      await AuditLog.create({ actorId: user.id, entityType: 'User', entityId: user.id, action: 'password_reset',
        before: { sessionVersion: beforeVersion }, after: { sessionVersion }, reason: '一次性連結完成重設' }, { transaction })
      return { ok: true }
    })
  }

  return { issue: args => issueOrRevoke(args), revoke: args => issueOrRevoke({ ...args, revoke: true }), findActive, consume }
}

module.exports = { createPasswordResetService }
