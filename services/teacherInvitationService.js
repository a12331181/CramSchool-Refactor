// 邀請與註冊沿用 AccountWrites 鎖；同一信箱重發即替換 tokenHash。
const { Transaction, Validator } = require('sequelize')
const { TeacherInvitation, User, sequelize } = require('../models')
const { INVITATION_HOURS } = require('../constants/teacherInvitation')
const { hashToken, generateToken, tokenStatus } = require('../utils/accountTokens')
const { lockAccountWrites } = require('./accountLifecycleService')

function readEmail(email) {
  const address = typeof email === 'string' ? email.trim().toLowerCase() : ''
  return address.length <= 254 && Validator.isEmail(address, { allow_utf8_local_part: false }) ? address : null
}

function withInvitationWrite(actorId, operation) {
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async transaction => {
    await lockAccountWrites(sequelize, transaction)
    const admin = await User.findOne({
      where: { id: actorId, isAdmin: true, isActive: true }, attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE
    })
    if (!admin) return { ok: false, code: 'FORBIDDEN' }
    return operation(transaction)
  })
}

async function createTeacherInvitation({ email, actorId }) {
  const address = readEmail(email)
  if (!address) return { ok: false, code: 'INVALID_EMAIL' }
  return withInvitationWrite(actorId, async transaction => {
    const existing = await User.findOne({ where: { email: address }, attributes: ['id'], transaction })
    if (existing) return { ok: false, code: 'EMAIL_EXISTS' }
    const { token, tokenHash } = generateToken()
    const expiresAt = new Date(Date.now() + INVITATION_HOURS * 60 * 60 * 1000)
    await TeacherInvitation.upsert({ email: address, tokenHash, expiresAt, createdByUserId: actorId,
      usedAt: null, revokedAt: null, revokedByUserId: null }, { transaction })
    return { ok: true, token, email: address, expiresAt }
  })
}

async function revokeTeacherInvitation({ email, actorId }) {
  const address = readEmail(email)
  if (!address) return { ok: false, code: 'INVALID_EMAIL' }
  return withInvitationWrite(actorId, async transaction => {
    const invite = await TeacherInvitation.findByPk(address, { transaction, lock: transaction.LOCK.UPDATE })
    if (!invite || tokenStatus(invite) !== 'active') return { ok: false, code: 'INVITATION_UNAVAILABLE' }
    await invite.update({ revokedAt: new Date(), revokedByUserId: actorId }, { transaction })
    return { ok: true }
  })
}

async function getActiveInvitation(token, { email, transaction } = {}) {
  const tokenHash = hashToken(token)
  if (!tokenHash) return null
  const invite = transaction
    ? await TeacherInvitation.findByPk(email, { transaction, lock: transaction.LOCK.UPDATE })
    : await TeacherInvitation.findOne({ where: { tokenHash } })
  if (!invite || invite.tokenHash !== tokenHash || tokenStatus(invite) !== 'active') return null
  return invite
}

async function getRecentInvitations() {
  const rows = await TeacherInvitation.findAll({ attributes: ['email', 'expiresAt', 'usedAt', 'revokedAt'],
    order: [['updatedAt', 'DESC'], ['email', 'ASC']], limit: 50, raw: true })
  return rows.map(row => ({ email: row.email, expiresAt: row.expiresAt, status: tokenStatus(row) }))
}

module.exports = { createTeacherInvitation, revokeTeacherInvitation, getActiveInvitation, getRecentInvitations }
