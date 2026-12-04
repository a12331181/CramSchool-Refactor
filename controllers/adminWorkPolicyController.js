const { createWorkPolicyService } = require('../services/workPolicyService')
const service = createWorkPolicyService(require('../models'))
const { readPositiveId, readNonNegativeInt32 } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')
const { getTaipeiDate } = require('../utils/date')
const { effectivePolicy } = require('../utils/workPolicy')
const { LABELS } = require('../constants/workPolicy')
const STATUS = require('../constants/teacherStatus')
async function list(req, res) {
  const data = await service.list(readPositiveId(req.params.teacherId))
  if (!data) return sendPageError(res, 404, '找不到教師。')
  const today = getTaipeiDate()
  const current = effectivePolicy(data.policies, today)
  return res.render('admin/teachers/work-policies', {employeeTab:'policy', teacher: data.teacher, today,
    canAppend: [STATUS.ACTIVE, STATUS.ON_LEAVE].includes(data.teacher.status), latestId: data.policies[0]?.id ?? 0,
    currentLabel: current ? LABELS[current.mode] : '尚未設定', policies: data.policies.map((p, i) => ({ ...p, label: LABELS[p.mode], until: data.policies[i - 1]?.effectiveOn ?? null })) })
}
async function append(req, res) {
  const teacherId = readPositiveId(req.params.teacherId)
  const body = req.body ?? {}
  const result = await service.append({ teacherId, actorId: req.user.id, sessionVersion: req.user.sessionVersion,
    expectedLatestId: readNonNegativeInt32(body.expectedLatestId), effectiveOn: body.effectiveOn, mode: body.mode,
    lateTolerance: readNonNegativeInt32(body.lateTolerance), earlyTolerance: readNonNegativeInt32(body.earlyTolerance), reason: body.reason })
  if (!result.ok) return sendPageError(res, result.code === 'FORBIDDEN' ? 403 : result.code === 'INVALID_POLICY' ? 400 : 409, ({ INVALID_POLICY: '請確認工作制度、日期、容許分鐘及原因。', POLICY_DATE_CONFLICT: '生效日期須晚於既有最新版本；已有制度時最早為明日。', POLICY_CHANGED: '工作制度已變更，請重新整理頁面。', TEACHER_UNAVAILABLE: '教師不存在或已離職。' })[result.code])
  req.flash('success_messages', '已新增工作制度版本。')
  return res.redirect(303, `/admin/teachers/${teacherId}/work-policies`)
}
module.exports = { list, append }
