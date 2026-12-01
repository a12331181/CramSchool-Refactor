const { randomUUID } = require('node:crypto')
const { Teacher } = require('../models')
const { teacherClockService } = require('../services/teacherClockService')
const { readPositiveId } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')
const { getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')
const { TYPES, LABELS } = require('../utils/teacherClock')
const service = teacherClockService()
async function show(req, res, id, admin) {
  const today = getTaipeiDate(), day = req.query.day ?? today
  const data = await service.list(id, day, req.user)
  if (!data) return sendPageError(res, 404, '找不到可查閱的出勤紀錄。')
  const base = admin ? `/admin/teachers/${id}/work-clock` : '/cramschool/teachers/work-clock'
  return res.render('teachers/work-clock', { ...data, base, day, today, admin, workspaceTitle: '教師打卡紀錄', activeNav: admin ? 'admin-teachers' : 'work-clock', canClock: !admin && day === today && data.teacher.status === 1,
    actions: TYPES.map(kind => ({ kind, label: LABELS[kind], key: randomUUID() })), events: data.events.map(e => ({ ...e, label: LABELS[e.kind], time: formatTaipeiDateTime(new Date(e.occurredAt)), flagText: e.flags.join(', ') })),
    minutes: data.analysis.complete ? Math.floor(data.analysis.durationMs / 60000) : null })
}
async function ownList(req, res) {
  const teacher = await Teacher.findOne({ where: { UserId: req.user.id }, attributes: ['id'], raw: true })
  if (!teacher) return sendPageError(res, 403, '目前帳號沒有教師身分。')
  return show(req, res, teacher.id, false)
}
async function adminList(req, res) { return show(req, res, readPositiveId(req.params.teacherId), true) }
async function clock(req, res) {
  const result = await service.clock({ actor: { id: req.user.id, sessionVersion: req.user.sessionVersion }, kind: req.body?.kind, requestKey: req.body?.requestKey })
  if (!result.ok) return sendPageError(res, result.code === 'FORBIDDEN' ? 403 : 409, '無法打卡，請重新整理後核對。')
  req.flash('success_messages', result.replay ? '此打卡已保存。' : '已保存伺服器時間；異常事件仍保留待核對。')
  return res.redirect(303, `/cramschool/teachers/work-clock?day=${result.day}`)
}
module.exports = { ownList, adminList, clock }
