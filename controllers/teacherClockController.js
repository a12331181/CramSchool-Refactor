const {requestPage,requestReturn}=require('../utils/hrRequestReturn')
const { randomUUID } = require('node:crypto')
const { Teacher } = require('../models')
const { teacherClockService } = require('../services/teacherClockService')
const { readPositiveId } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')
const { getTaipeiDate } = require('../utils/date')
const { TYPES, LABELS } = require('../utils/teacherClock')
const service = teacherClockService()
const { clockCorrectionService } = require('../services/clockCorrectionService')
const { proposalText, preciseTime } = require('../utils/clockCorrection')
const corrections = clockCorrectionService()
async function show(req, res, id, admin) {
  const today = getTaipeiDate(), day = req.query.day ?? today
  const data = await service.list(id, day, req.user)
  if (!data) return sendPageError(res, 404, '找不到可查閱的出勤紀錄。')
  const base = admin ? `/admin/teachers/${id}/work-clock` : '/cramschool/teachers/work-clock'
  const corrected = await corrections.list(id, day, req.user)
  if (!corrected) return sendPageError(res, 404, '找不到可查閱的出勤紀錄。')
  const pending = corrected.corrections.some(c => c.status === 'pending')
  const page=admin?requestPage(req.query.requestPage):null
  return res.render('teachers/work-clock', {requestPage:page,requestReturn:requestReturn('correction',String(page))??'/admin/hr/requests?kind=correction',employeeTab:'clock', ...data, base, day, today, admin, corrected, canAdminReview:admin&&!corrected.isOwner&&day<today,reviewNextDay:admin&&!corrected.isOwner&&day===today&&pending, selfReviewBlocked:admin&&corrected.isOwner, canCorrect: day < today && !pending && (!admin||!corrected.isOwner), basis: corrected.basis, proposal: proposalText(corrected.events),
    correctionRows: corrected.corrections.map(c => ({ ...c, proposalText: proposalText(c.proposedEvents), pending: c.status === 'pending' })), effectiveMinutes: corrected.analysis.complete ? Math.floor(corrected.analysis.durationMs / 60000) : null, workspaceTitle: '教師打卡紀錄', activeNav: admin ? 'admin-teachers' : 'work-clock', canClock: !admin && data.canClock, clockPolicyBlocked: !admin && day === today && data.teacher.status === 1 && !data.canClock,
    actions: TYPES.map(kind => ({ kind, label: LABELS[kind], key: randomUUID() })), events: data.events.map(e => ({ ...e, label: LABELS[e.kind], time: preciseTime(e.occurredAt), flagText: (e.flags ?? []).map(f => ({ INVALID_SEQUENCE:'事件順序異常', NO_PLANNED_SHIFT:'無預定班次', OUTSIDE_SHIFT:'超出預定班次' })[f] ?? f).join('、') })),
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
  if (result.code === 'CLOCK_POLICY_REQUIRED') return sendPageError(res, 403, '目前工作制度不允許打卡；僅授課教師請使用實際工作時間確認，未設定工作制度者請聯絡管理員。')
  if (!result.ok) return sendPageError(res, result.code === 'FORBIDDEN' ? 403 : 409, '無法打卡，請重新整理後核對。')
  req.flash('success_messages', result.replay ? '此打卡已保存。' : '已保存伺服器時間；異常事件仍保留待核對。')
  return res.redirect(303, `/cramschool/teachers/work-clock?day=${result.day}`)
}
async function correct(req,res,admin,review=false) {
  const teacher = admin ? { id: readPositiveId(req.params.teacherId) } : await Teacher.findOne({where:{UserId:req.user.id},attributes:['id'],raw:true})
  if (!teacher) return sendPageError(res,403,'目前帳號沒有教師身分。')
  const body=req.body??{}, input={teacherId:teacher.id,day:body.day,actor:{id:req.user.id,sessionVersion:req.user.sessionVersion},basis:body.basis,reason:body.reason,proposal:body.proposal,direct:admin,correctionId:readPositiveId(body.correctionId),decision:body.decision}
  const result=await (review?corrections.review(input):corrections.submit(input))
  if(!result.ok) return sendPageError(res,['FORBIDDEN','SELF_REVIEW'].includes(result.code)?403:409,result.code==='SELF_REVIEW'?'不可自行審核或直接核准本人出勤。':'無法保存更正：請確認日期、完整事件順序、原因及是否已有待審核或更新的資料。')
  req.flash('success_messages','已保存更正及稽核紀錄。')
  return res.redirect(303,(admin&&review&&requestReturn('correction',body.requestPage))||`${admin?`/admin/teachers/${teacher.id}/work-clock`:'/cramschool/teachers/work-clock'}?day=${input.day}`)
}
module.exports = { ownList, adminList, clock, quickClock: clock, ownCorrection:(req,res)=>correct(req,res,false), adminCorrection:(req,res)=>correct(req,res,true), reviewCorrection:(req,res)=>correct(req,res,true,true) }
