const fs = require('node:fs/promises')
const { constants } = require('node:fs')
const path = require('node:path')
const { isEnabled } = require('../utils/accountLifecycle')
const { studentIds, leftMakeupIds } = require('../policies/resourceScope')
const { MAX_IMAGE_SIZE_MB } = require('../constants/imageUpload')

const imageName = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.(?:png|jpe?g|gif|webp)$/i
function createProfilePhoto({ Student, Teacher, resourceScope, getStorageConfig }) {
  return async function profilePhoto(req, res) {
    const name = req.params.filename
    if (!isEnabled(req.user) || typeof name !== 'string' || !imageName.test(name)) return res.sendStatus(404)
    const scope = await resourceScope(req.user)
    const image = '/upload/' + name
    const [student, teacher, retained] = await Promise.all([
      Student.findOne({ attributes: ['id'], where: { image, ...(scope.admin ? {} : { id: studentIds(scope), status: 1 }) }, raw: true }),
      Teacher.findOne({ attributes: ['id'], where: { image, ...(scope.admin ? {} : { UserId: req.user.id }) }, raw: true }),
      !scope.admin && leftMakeupIds(scope).length ? Student.findOne({attributes:['id'],where:{image,id:leftMakeupIds(scope),status:2},raw:true}) : null
    ])
    if (!student && !teacher && !retained) return res.sendStatus(404)
    const filePath = path.join(getStorageConfig().uploadDir, name)
    let handle
    try {
      // 開啟後從相同 descriptor 讀取，拒絕 symlink（支援的作業系統）及非普通檔案。
      if (!(await fs.lstat(filePath)).isFile()) return res.sendStatus(404)
      handle = await fs.open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
      const stat = await handle.stat()
      if (!stat.isFile() || stat.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) return res.sendStatus(404)
      const data = await handle.readFile()
      if (data.length > MAX_IMAGE_SIZE_MB * 1024 * 1024) return res.sendStatus(404)
      res.set({ 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff' })
      return res.type(path.extname(name)).send(data)
    } catch (error) {
      if (['ENOENT', 'ELOOP', 'ENOTDIR'].includes(error.code)) return res.sendStatus(404)
      throw error
    } finally {
      if (handle) await handle.close()
    }
  }
}
function profilePhoto(req, res) {
  return createProfilePhoto({ ...require('../models'), resourceScope: require('../policies/resourceScope').resourceScope, getStorageConfig: require('../config/runtime').getStorageConfig })(req, res)
}
module.exports = { profilePhoto, createProfilePhoto, imageName }
