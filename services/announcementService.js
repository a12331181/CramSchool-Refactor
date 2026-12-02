const { isEnabled, isEffectiveAdmin, readReason } = require('../utils/accountLifecycle')
const { readPositiveId, readNonNegativeInt32 } = require('../utils/formNumbers')
const { getTaipeiDate } = require('../utils/date')
function createAnnouncementService({ sequelize, SchoolAnnouncement, User, AuditLog }, now = () => new Date()) {
  async function listPublished(viewer, { offset = 0, limit = 20 } = {}) {
    if (!isEnabled(viewer) || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) return { rows: [], count: 0 }
    return SchoolAnnouncement.findAndCountAll({ where: { deletedAt: null }, attributes: ['id','title','content','publishedOn','version'], raw: true, offset, limit, order: [['publishedAt','DESC'],['id','DESC']] })
  }
  async function listForAdmin(viewer, { offset = 0, limit = 20 } = {}) {
    if (!isEffectiveAdmin(viewer)) return null
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) return null
    return SchoolAnnouncement.findAndCountAll({ where: { deletedAt: null }, attributes: ['id','title','publishedOn','version'], raw: true, offset, limit, order: [['publishedAt','DESC'],['id','DESC']] })
  }
  async function getForAdmin(viewer, id) {
    const key = readPositiveId(id)
    if (!isEffectiveAdmin(viewer) || !Number.isSafeInteger(key)) return null
    const row = await SchoolAnnouncement.findByPk(key, { attributes: ['id','title','content','publishedOn','publishedAt','version','deletedAt'], raw: true })
    return row && !row.deletedAt ? row : null
  }
  async function mutate({ viewer, id, version, title, content, reason, remove = false }) {
    const creating = id === undefined
    const key = creating ? null : readPositiveId(id)
    const expected = creating ? 0 : readNonNegativeInt32(version)
    const note = creating || remove ? null : readReason(reason)
    if (!isEffectiveAdmin(viewer) || (creating && remove) || (!creating && (!Number.isSafeInteger(key) || !Number.isSafeInteger(expected) || expected >= 2147483647 || (!remove && !note)))) return false
    if (!remove && (typeof title !== 'string' || !title.trim() || title.trim().length > 120 || typeof content !== 'string' || !content.trim() || Buffer.byteLength(content)>20000)) return false
    return sequelize.transaction(async transaction => {
      const locked = { transaction, lock: transaction.LOCK.UPDATE }
      const user = await User.findByPk(viewer.id, { ...locked, attributes:['id','isAdmin','isActive','sessionVersion'], raw:true })
      if (!isEffectiveAdmin(user) || user.sessionVersion !== viewer.sessionVersion) return false
      const current = creating ? null : await SchoolAnnouncement.findByPk(key, locked)
      if (!creating && (!current || current.deletedAt || current.version !== expected)) return false
      const before = current ? current.get({plain:true}) : null
      const instant = now()
      const values = remove ? { deletedAt:instant, version:expected+1 } : { title:title.trim(), content:content.trim(), ...(creating ? { publishedOn:getTaipeiDate(instant),publishedAt:instant,createdBy:user.id } : { version:expected+1 }) }
      const row = creating ? await SchoolAnnouncement.create(values,{transaction}) : await current.update(values,{transaction})
      await AuditLog.create({actorId:user.id,entityType:'SchoolAnnouncement',entityId:row.id,action:creating?'create':remove?'delete':'update',before,after:row.get({plain:true}),reason:note},{transaction})
      return row
    })
  }
  const create = ({ viewer, title, content }) => mutate({ viewer, title, content })
  const update = ({ viewer, id, version, title, content, reason }) => id === undefined ? false : mutate({ viewer, id, version, title, content, reason })
  const remove = ({ viewer, id, version }) => id === undefined ? false : mutate({ viewer, id, version, remove: true })
  return { listPublished, listForAdmin, getForAdmin, create, update, remove }
}
const announcementService = () => createAnnouncementService(require('../models'))
module.exports={createAnnouncementService,announcementService}
