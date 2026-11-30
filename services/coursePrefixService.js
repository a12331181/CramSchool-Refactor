const { UniqueConstraintError } = require('sequelize')
const { CoursePrefix, AuditLog, sequelize } = require('../models')
const { runWriteTransaction } = require('../utils/writeTransaction')
const { isWritableVersion } = require('../utils/writeRequest')
const validCode = code => typeof code === 'string' && /^[A-Z]{2}$/.test(code)
const validName = name => typeof name === 'string' && name.trim().length <= 80
const validId = id => Number.isInteger(id) && id > 0 && id <= 2147483647
function listPrefixes() { return CoursePrefix.findAll({ order: [['code', 'ASC']], raw: true }) }
async function createPrefix({ code, name, actorId }) {
  if (!validCode(code) || !validName(name) || !validId(actorId)) return { ok: false, code: 'INVALID_PREFIX' }
  try {
    return await runWriteTransaction(sequelize, {}, async transaction => {
      const prefix = await CoursePrefix.create({ code, name: name.trim() || null, isActive: true }, { transaction })
      await AuditLog.create({ actorId, entityType: 'CoursePrefix', entityId: prefix.id, action: 'create', after: { code, name: prefix.name } }, { transaction })
      return { ok: true }
    })
  } catch (error) {
    if (error instanceof UniqueConstraintError) return { ok: false, code: 'DUPLICATE_PREFIX' }
    throw error
  }
}
async function updatePrefix({ id, version, action, name, actorId }) {
  if (!validId(id) || !validId(actorId) || !isWritableVersion(version, 2147483647) || !['name', 'enable', 'disable'].includes(action) || (action === 'name' && !validName(name))) return { ok: false, code: 'INVALID_PREFIX' }
  return runWriteTransaction(sequelize, {}, async transaction => {
    const prefix = await CoursePrefix.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE })
    if (!prefix || prefix.version !== version) return { ok: false, code: 'PREFIX_CHANGED' }
    const before = { name: prefix.name, isActive: prefix.isActive }
    const after = action === 'name' ? { ...before, name: name.trim() || null } : { ...before, isActive: action === 'enable' }
    if (before.name === after.name && before.isActive === after.isActive) return { ok: true }
    await prefix.update({ ...after, version: version + 1 }, { transaction })
    await AuditLog.create({ actorId, entityType: 'CoursePrefix', entityId: id, action, before, after }, { transaction })
    return { ok: true }
  })
}
module.exports = { listPrefixes, createPrefix, updatePrefix }
