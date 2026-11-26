const MAX_SESSION_VERSION = 2147483647

function isEnabled(user) {
  return Boolean(user && (user.isActive === true || user.isActive === 1))
}

function isEffectiveAdmin(user) {
  return isEnabled(user) && (user.isAdmin === true || user.isAdmin === 1)
}

function nextSessionVersion(user) {
  if (!Number.isInteger(user.sessionVersion) || user.sessionVersion < 1 || user.sessionVersion >= MAX_SESSION_VERSION) {
    throw Error('Invalid session version; administrative recovery required')
  }
  return user.sessionVersion + 1
}

function canChangeAccount(target, users, updates) {
  const after = { isActive: target.isActive, isAdmin: target.isAdmin, ...updates }
  return !isEffectiveAdmin(target) || isEffectiveAdmin(after) ||
    users.some(user => user.id !== target.id && isEffectiveAdmin(user))
}

function readReason(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 255 &&
    !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : null
}

function sessionIdentity(user) {
  if (!isEnabled(user) || !Number.isSafeInteger(user.id) || user.id < 1 ||
      !Number.isInteger(user.sessionVersion) || user.sessionVersion < 1) return null
  return { id: user.id, version: user.sessionVersion }
}

function validSessionIdentity(identity) {
  return Boolean(identity && Number.isSafeInteger(identity.id) && identity.id > 0 &&
    Number.isInteger(identity.version) && identity.version >= 1 && identity.version <= MAX_SESSION_VERSION)
}

function matchesSessionIdentity(user, identity) {
  return validSessionIdentity(identity) && isEnabled(user) && user.id === identity.id && user.sessionVersion === identity.version
}

module.exports = { isEnabled, isEffectiveAdmin, nextSessionVersion, canChangeAccount, readReason,
  sessionIdentity, validSessionIdentity, matchesSessionIdentity }
