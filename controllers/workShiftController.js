const { shiftService } = require('../services/shiftService')
const service = shiftService()
const { Teacher } = require('../models')
const { readPositiveId, readNonNegativeInt32 } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')
const { getTaipeiDate } = require('../utils/date')
const { parseWeek, parseDay, displayDay, monthWindow } = require('../utils/shiftPlan')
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
  return res.render('teachers/work-shifts', {employeeTab:'schedule', workspaceTitle: admin ? '教師工作班表' : '我的工作班表', activeNav: admin ? 'admin-teachers' : 'work-shifts', teacher: data.teacher, month, today, admin, canAdjust: admin && data.teacher.status === 1, policies, plans: data.plans.map(p => ({ ...p, editable: admin && data.teacher.status === 1 && p.workDate >= today, segmentsText: displayDay(p.segments), text: displayDay(p.segments) || '無預定班次' })) })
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
async function adjust(req, res) {
  const id = readPositiveId(req.params.teacherId), body = req.body ?? {}
  const result = await service.adjustDay({ teacherId: id, actor: actor(req), day: body.day,
    expectedId: readNonNegativeInt32(body.expectedId), expectedVersion: readNonNegativeInt32(body.expectedVersion), segments: parseDay(body.segments), reason: body.reason })
  if (!result.ok) return sendPageError(res, result.code === 'FORBIDDEN' ? 403 : result.code === 'INVALID_SHIFT' ? 400 : 409, ({
    INVALID_SHIFT: '請確認日期、時段、休息及調整原因。', PAST_SHIFT: '已過日期不可直接修改預定班表。',
    POLICY_UNAVAILABLE: '此日沒有有效制度，或僅授課不得建立工作班次。', SHIFT_CHANGED: '班表已變更，請重新整理後操作。',
    TEACHER_UNAVAILABLE: '教師目前非在職。' })[result.code])
  req.flash('success_messages', '已保存人工班表調整及異動原因。')
  return res.redirect(303, `/admin/teachers/${id}/work-shifts?month=${body.day.slice(0, 7)}`)
}
module.exports = { adminList, ownList, configure, generate, adjust }
