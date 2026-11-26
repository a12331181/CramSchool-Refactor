const { randomUUID } = require('node:crypto')
const { sessionIdentity } = require('../utils/accountLifecycle')
const { IDLE_MS, ABSOLUTE_MS, validLeaseIdentity, isCurrentLease } = require('../utils/sessionLeasePolicy')

// Session Store 仍由 express-session 管理。另以極小的登入租約保存可信的活動時間，
// 避免平行請求覆寫 session JSON、登出後舊請求回寫 session 等狀況恢復已撤銷登入。
function createSessionLeaseService({ SessionLease, sequelize, Transaction, now = Date.now, newId = randomUUID }) {
  async function create(user) {
    const identity = sessionIdentity(user)
    if (!identity) throw Error('Invalid session identity')
    const stamp = new Date(now())
    const leaseId = newId()
    // 在登入時有限清理舊租約；未清理的過期租約仍不能登入。
    await sequelize.query(`DELETE FROM SessionLeases
      WHERE lastSeenAt <= :idle OR issuedAt <= :absolute
      ORDER BY lastSeenAt LIMIT 100`, { replacements: {
      idle: new Date(stamp.getTime() - IDLE_MS), absolute: new Date(stamp.getTime() - ABSOLUTE_MS)
    } })
    await SessionLease.create({ id: leaseId, UserId: identity.id, sessionVersion: identity.version, issuedAt: stamp, lastSeenAt: stamp })
    return { ...identity, leaseId }
  }

  async function touch(identity) {
    if (!validLeaseIdentity(identity)) return false
    return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async transaction => {
      const lease = await SessionLease.findByPk(identity.leaseId, { transaction, lock: transaction.LOCK.UPDATE })
      // 取得鎖後才讀取時間，並行請求不會將有效時間寫回較早時刻。
      const stamp = now()
      if (!isCurrentLease(lease, identity, stamp)) return false
      await lease.update({ lastSeenAt: new Date(stamp) }, { transaction })
      return true
    })
  }

  async function revoke(identity) {
    if (!validLeaseIdentity(identity)) return
    await SessionLease.destroy({ where: { id: identity.leaseId, UserId: identity.id, sessionVersion: identity.version } })
  }

  return { create, touch, revoke }
}

module.exports = { createSessionLeaseService }
