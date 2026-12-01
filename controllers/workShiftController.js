const { shiftService } = require('../services/shiftService')
const service = shiftService()
const { Teacher } = require('../models')
const { readPositiveId } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')
const { getTaipeiDate } = require('../utils/date')
const { parseWeek, displayDay, monthWindow } = require('../utils/shiftPlan')
const { LABELS } = require('../constants/workPolicy')
const days = ['日', '一', '二', '三', '四', '五', '六']
function monthOf(req) { return req.query.month === undefined ? getTaipeiDate().slice(0, 7) : req.query.month }
function actor(req) { return { id: req.user.id, sessionVersion: req.user.sessionVersion } }
async function show(req, res, id, admin) {
  const month = monthOf(req)
  if (!monthWindow(month)) return sendPageError(res, 400, '月份格式錯誤。')
  const data = await service.list(id, month, req.user)
  if (!data) return sendPageError(res, 404, '找不到可查閱的教師班表。')
  const today = getTaipeiDate()
  const policies = data.policies.map((p, i) => {
    const template = data.templates.find(t => t.TeacherWorkPolicyId === p.id)
    return { ...p, label: LABELS[p.mode], template, canConfigure: !template && p.mode !== 'teaching_only' && data.teacher.status !== 3 && (!data.policies[i + 1] || data.policies[i + 1].effectiveOn > today), days: days.map((label, index) => ({ label, index, value: template ? displayDay(template.week[index]) : '' })) }
  })
  return res.render('teachers/work-shifts', { workspaceTitle: admin ? '教師工作班表' : '我的工作班表', activeNav: admin ? 'admin-teachers' : 'work-shifts', teacher: data.teacher, month, admin, policies, plans: data.plans.map(p => ({ ...p, text: displayDay(p.segments) || '無預定班次' })) })
}
async function adminList(req, res) { return show(req, res, readPositiveId(req.params.teacherId), true) }
async function ownList(req, res) {
  const teacher = await Teacher.findOne({ where: { UserId: req.user.id }, attributes: ['id'], raw: true })
  if (!teacher) return sendPageError(res, 403, '目前帳號沒有教師身分。')
  return show(req, res, teacher.id, false)
}
async function configure(req, res) {
  const id = readPositiveId(req.params.teacherId), body = req.body ?? {}
  const result = await service.configure({ teacherId: id, actor: actor(req), policyId: readPositiveId(body.policyId), week: parseWeek(body), reason: body.reason })
  if (!result.ok) return sendPageError(res, result.code === 'FORBIDDEN' ? 403 : 409, '無法設定週範本：請確認制度仍有效、時間格式、重疊、原因及是否已有範本。')
  req.flash('success_messages', '已建立週範本，可產生指定月份班表。')
  return res.redirect(303, `/admin/teachers/${id}/work-shifts`)
}
async function generate(req, res) {
  const id = readPositiveId(req.params.teacherId), month = req.body?.month
  if (!monthWindow(month)) return sendPageError(res, 400, '月份格式錯誤。')
  const result = await service.generateTeacher(id, { actor: actor(req), month })
  if (!result.ok) return sendPageError(res, result.code === 'FORBIDDEN' ? 403 : 409, '無法產生班表，請確認教師及月份。')
  req.flash('success_messages', result.skipped ? '教師非在職，未產生班表。' : `新增 ${result.created} 日班表；制度不符 ${result.mismatches} 日保留待核對。`)
  return res.redirect(303, `/admin/teachers/${id}/work-shifts?month=${encodeURIComponent(month)}`)
}
module.exports = { adminList, ownList, configure, generate }
