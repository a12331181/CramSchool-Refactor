const { validSessionIdentity } = require('./accountLifecycle')
const IDLE_MS = 60 * 60 * 1000
const ABSOLUTE_MS = 12 * 60 * 60 * 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function validLeaseIdentity(identity) {
  return validSessionIdentity(identity) && typeof identity.leaseId === 'string' && UUID.test(identity.leaseId)
}

function isCurrentLease(lease, identity, now) {
  if (!lease || !validLeaseIdentity(identity) || lease.id !== identity.leaseId ||
      lease.UserId !== identity.id || lease.sessionVersion !== identity.version) return false
  const issued = lease.issuedAt instanceof Date ? lease.issuedAt.getTime() : NaN
  const last = lease.lastSeenAt instanceof Date ? lease.lastSeenAt.getTime() : NaN
  return Number.isFinite(now) && Number.isFinite(issued) && Number.isFinite(last) &&
    issued <= last && last <= now && now - last < IDLE_MS && now - issued < ABSOLUTE_MS
}

module.exports = { IDLE_MS, ABSOLUTE_MS, validLeaseIdentity, isCurrentLease }
