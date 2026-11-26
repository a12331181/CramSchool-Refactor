const { createHash, randomBytes } = require('node:crypto')
const { validateBootstrapPassword } = require('./bootstrapPolicy')
const RESET_MINUTES = 30

function hashToken(token) {
  if (typeof token !== 'string' || token.length !== 64 || !/^[0-9a-f]{64}$/.test(token)) return null
  return createHash('sha256').update(token).digest('hex')
}

function generateToken() {
  const token = randomBytes(32).toString('hex')
  return { token, tokenHash: hashToken(token) }
}

function tokenStatus(row, now = Date.now()) {
  if (!row) return 'unavailable'
  if (row.usedAt != null) return 'used'
  if (row.revokedAt != null) return 'revoked'
  const expires = row.expiresAt instanceof Date ? row.expiresAt.getTime() : NaN
  return Number.isFinite(expires) && expires > now ? 'active' : 'expired'
}

function validNewPassword(password) {
  try { validateBootstrapPassword(password); return true } catch { return false }
}

module.exports = { RESET_MINUTES, hashToken, generateToken, tokenStatus, validNewPassword }
