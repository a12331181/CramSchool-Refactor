const rooms = require('../services/classroomService')
const { readPositiveId, readNonNegativeInt32 } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')
const messages = {
  INVALID_ROOM: '教室編號須為兩個大寫英文字母，請確認表單。',
  DUPLICATE_NAME: '此教室編號已存在。', ROOM_CHANGED: '教室資料已變更，請重新載入。',
  ROOM_USED: '曾使用或無法確認歷史的教室不得改名或刪除。', ROOM_HAS_FUTURE_SESSIONS: '仍有未結束的已排定課堂，請先調課或取消。'
}
async function list(req, res) {
  return res.render('admin/classrooms/index', { workspaceTitle: '教室管理', activeNav: 'admin-classrooms', rooms: await rooms.listRooms() })
}
async function finish(req, res, result) {
  if (!result.ok) return sendPageError(res, result.code === 'INVALID_ROOM' ? 400 : 409, messages[result.code])
  req.flash('success_messages', '教室資料已儲存。')
  return res.redirect(303, '/admin/classrooms')
}
async function create(req, res) { return finish(req, res, await rooms.createRoom(req.body?.name, req.user.id)) }
async function update(req, res) {
  return finish(req, res, await rooms.changeRoom({ id: readPositiveId(req.params.id), version: readNonNegativeInt32(req.body?.version), actorId: req.user.id, action: req.body?.action, name: req.body?.name }))
}
module.exports = { list, create, update }
