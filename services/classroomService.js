const { Op, UniqueConstraintError } = require('sequelize')
const { Classroom, Calendar, AuditLog, sequelize } = require('../models')
const { runWriteTransaction } = require('../utils/writeTransaction')
const { isWritableVersion } = require('../utils/writeRequest')
const STATUS = require('../constants/courseSessionStatus')

const validName = name => typeof name === 'string' && /^[A-Z]{2}$/.test(name)
const validId = id => Number.isInteger(id) && id > 0 && id <= 2147483647
async function withScheduleLock(work) {
  try {
    return await runWriteTransaction(sequelize, {}, async transaction => {
      const [rows] = await sequelize.query('SELECT id FROM ScheduleWrites WHERE id = 1 FOR UPDATE', { transaction })
      if (rows.length !== 1 || Number(rows[0].id) !== 1) throw new Error('Schedule write lock is missing.')
      return work(transaction)
    })
  } catch (error) {
    if (error instanceof UniqueConstraintError) return { ok: false, code: 'DUPLICATE_NAME' }
    throw error
  }
}
function listRooms() { return Classroom.findAll({ order: [['isActive', 'DESC'], ['name', 'ASC']], raw: true }) }
async function createRoom(name, actorId) {
  if (!validName(name) || !validId(actorId)) return { ok: false, code: 'INVALID_ROOM' }
  return withScheduleLock(async transaction => {
    const room = await Classroom.create({ name, isActive: true, hasBeenUsed: false }, { transaction })
    await AuditLog.create({ actorId, entityType: 'Classroom', entityId: room.id, action: 'create', after: { name, isActive: true } }, { transaction })
    return { ok: true }
  })
}
async function changeRoom({ id, version, actorId, action, name }) {
  if (!validId(id) || !validId(actorId) || !isWritableVersion(version, 2147483647) || !['rename', 'enable', 'disable', 'delete'].includes(action) || (action === 'rename' && !validName(name))) return { ok: false, code: 'INVALID_ROOM' }
  return withScheduleLock(async transaction => {
    const locked = { transaction, lock: transaction.LOCK.UPDATE }
    const room = await Classroom.findByPk(id, locked)
    if (!room || room.version !== version) return { ok: false, code: 'ROOM_CHANGED' }
    const before = { name: room.name, isActive: room.isActive }
    if (action === 'delete') {
      if (room.hasBeenUsed || await Calendar.count({ where: { ClassroomId: id }, transaction })) return { ok: false, code: 'ROOM_USED' }
      await AuditLog.create({ actorId, entityType: 'Classroom', entityId: id, action, before }, { transaction })
      await room.destroy({ transaction })
      return { ok: true }
    }
    if (action === 'rename') {
      if (room.name === name) return { ok: true }
      if (room.hasBeenUsed || await Calendar.count({ where: { ClassroomId: id }, transaction })) return { ok: false, code: 'ROOM_USED' }
    } else {
      if (room.isActive === (action === 'enable')) return { ok: true }
      if (action === 'disable' && await Calendar.count({ where: { ClassroomId: id, status: STATUS.SCHEDULED, endAt: { [Op.gt]: new Date() } }, transaction })) return { ok: false, code: 'ROOM_HAS_FUTURE_SESSIONS' }
    }
    const after = action === 'rename' ? { ...before, name } : { ...before, isActive: action === 'enable' }
    await room.update({ ...after, version: version + 1 }, { transaction })
    await AuditLog.create({ actorId, entityType: 'Classroom', entityId: id, action, before, after }, { transaction })
    return { ok: true }
  })
}
module.exports = { validName, listRooms, createRoom, changeRoom }
