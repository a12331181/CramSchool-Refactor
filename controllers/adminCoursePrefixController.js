const service = require('../services/coursePrefixService')
const { readPositiveId, readNonNegativeInt32 } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')
const messages = { INVALID_PREFIX: '請確認前綴及名稱。', DUPLICATE_PREFIX: '此課程前綴已存在。', PREFIX_CHANGED: '前綴資料已變更，請重新載入。' }
async function list(req, res) { return res.render('admin/course-prefixes/index', { workspaceTitle: '課程序號前綴', activeNav: 'admin-course-prefixes', prefixes: await service.listPrefixes() }) }
function finish(req, res, result) {
  if (!result.ok) return sendPageError(res, result.code === 'INVALID_PREFIX' ? 400 : 409, messages[result.code])
  req.flash('success_messages', '課程前綴已儲存。')
  return res.redirect(303, '/admin/course-prefixes')
}
async function create(req, res) { return finish(req, res, await service.createPrefix({ code: req.body?.code, name: req.body?.name, actorId: req.user.id })) }
async function update(req, res) { return finish(req, res, await service.updatePrefix({ id: readPositiveId(req.params.id), version: readNonNegativeInt32(req.body?.version), action: req.body?.action, name: req.body?.name, actorId: req.user.id })) }
module.exports = { list, create, update }
