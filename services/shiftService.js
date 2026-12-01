const { runWriteTransaction } = require('../utils/writeTransaction')
const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { isEffectiveAdmin, isEnabled, readReason } = require('../utils/accountLifecycle')
const { getTaipeiDate } = require('../utils/date')
const { validId, effectivePolicy } = require('../utils/workPolicy')
const { validWeek, monthWindow, workerHorizon, addDays, planDays } = require('../utils/shiftPlan')
const STATUS = require('../constants/teacherStatus')
const { MODES } = require('../constants/workPolicy')
function createShiftService({ sequelize, Teacher, User, TeacherWorkPolicy, ShiftTemplate, TeacherShift, AuditLog, Op, now = () => new Date() }) {
  const locked = transaction => ({ transaction, lock: transaction.LOCK.UPDATE })
  const policyList = (teacherId, options = {}) => TeacherWorkPolicy.findAll({ ...options, where: { TeacherId: teacherId }, order: [['effectiveOn', 'ASC']], raw: true })
  async function withWrite(teacherId, actor, work) {
    if (!validId(teacherId) || (actor && ![actor.id, actor.sessionVersion].every(validId))) return { ok: false, code: 'INVALID_SHIFT' }
    return runWriteTransaction(sequelize, {}, async transaction => {
      await lockScheduleWrites(sequelize, transaction)
      const opts = locked(transaction)
      if (actor) {
        const user = await User.findByPk(actor.id, opts)
        if (!isEffectiveAdmin(user) || user.sessionVersion !== actor.sessionVersion) return { ok: false, code: 'FORBIDDEN' }
      }
      const teacher = await Teacher.findByPk(teacherId, opts)
      if (!teacher || teacher.status === STATUS.LEFT) return { ok: false, code: 'TEACHER_UNAVAILABLE' }
      return work(teacher, transaction)
    })
  }
  async function configure({ teacherId, actor, policyId, week, reason }) {
    reason = readReason(reason)
    if (!actor || !validId(policyId) || !reason) return { ok: false, code: 'INVALID_SHIFT' }
    return withWrite(teacherId, actor, async (teacher, transaction) => {
      const opts = locked(transaction), policies = await policyList(teacherId, opts)
      const policy = policies.find(p => p.id === policyId), today = getTaipeiDate(now())
      const current = effectivePolicy(policies, today)
      if (!policy || !validWeek(week, policy.mode) || (current && current.effectiveOn > policy.effectiveOn)) return { ok: false, code: 'INVALID_SHIFT' }
      if (await ShiftTemplate.findOne({ ...opts, where: { TeacherWorkPolicyId: policyId } })) return { ok: false, code: 'TEMPLATE_EXISTS' }
      const startsOn = policy.effectiveOn > today ? policy.effectiveOn : today
      const template = await ShiftTemplate.create({ TeacherWorkPolicyId: policyId, startsOn, week, generatedThrough: null, createdBy: actor.id, createdAt: now() }, { transaction })
      await AuditLog.create({ actorId: actor.id, entityType: 'ShiftTemplate', entityId: template.id, action: 'create', after: { policyId, startsOn, week }, reason }, { transaction })
      return { ok: true }
    })
  }
  async function generateTeacher(teacherId, { actor = null, month = null } = {}) {
    if (month !== null && (!actor || !monthWindow(month))) return { ok: false, code: 'INVALID_SHIFT' }
    return withWrite(teacherId, actor, async (teacher, transaction) => {
      if (teacher.status !== STATUS.ACTIVE) return { ok: true, created: 0, mismatches: 0, skipped: true }
      const today = getTaipeiDate(now()), horizon = workerHorizon(today), opts = locked(transaction)
      const window = month === null ? null : monthWindow(month)
      if (window && window.start > horizon) return { ok: false, code: 'INVALID_SHIFT' }
      const policies = await policyList(teacherId, opts)
      let created = 0, mismatches = 0
      // 每個模板最多補建 62 日，cursor 同交易保存；指定月份不推進 cursor。
      for (let i = 0; i < policies.length; i++) {
        const policy = policies[i]
        if (policy.mode === MODES.TEACHING_ONLY) continue
        const template = await ShiftTemplate.findOne({ ...opts, where: { TeacherWorkPolicyId: policy.id } })
        if (!template) continue
        const next = policies[i + 1]?.effectiveOn
        const start = window ? [window.start, template.startsOn].sort().at(-1) : template.generatedThrough ? addDays(template.generatedThrough, 1) : template.startsOn
        const end = [horizon, next ? addDays(next, -1) : horizon, window ? window.end : addDays(start, 61)].sort()[0]
        if (start > end) continue
        const existing = await TeacherShift.findAll({ ...opts, where: { TeacherId: teacherId, workDate: { [Op.between]: [start, end] } }, raw: true })
        const plan = planDays({ policy, template, policies, existing, start, end })
        if (plan.rows.length) await TeacherShift.bulkCreate(plan.rows.map(row => ({ ...row, createdAt: now() })), { transaction })
        if (!window) await template.update({ generatedThrough: end }, { transaction })
        created += plan.rows.length; mismatches += plan.mismatches.length
      }
      if (actor && created) await AuditLog.create({ actorId: actor.id, entityType: 'Teacher', entityId: teacherId, action: 'generate_shifts', after: { month, created, mismatches }, reason: '依已確認週範本產生班表' }, { transaction })
      return { ok: true, created, mismatches }
    })
  }
  async function run({ signal } = {}) {
    const teachers = await Teacher.findAll({ attributes: ['id'], where: { status: STATUS.ACTIVE }, raw: true, order: [['id', 'ASC']] })
    let failed = false
    for (const teacher of teachers) {
      if (signal?.aborted) break
      try {
        const result = await generateTeacher(teacher.id)
        if (!result.ok && result.code !== 'TEACHER_UNAVAILABLE') failed = true
      } catch { failed = true }
    }
    if (failed) throw Error('Shift generation requires review.')
  }
  async function list(teacherId, month, viewer) {
    const window = monthWindow(month)
    if (!window || !validId(teacherId) || !isEnabled(viewer)) return null
    const teacher = await Teacher.findByPk(teacherId, { attributes: ['id', 'name', 'status', 'UserId'], raw: true })
    if (!teacher || (!isEffectiveAdmin(viewer) && teacher.UserId !== viewer.id)) return null
    const policies = await policyList(teacherId)
    const plans = await TeacherShift.findAll({ where: { TeacherId: teacherId, workDate: { [Op.between]: [window.start, window.end] } }, raw: true, order: [['workDate', 'ASC']] })
    const templates = isEffectiveAdmin(viewer) && policies.length ? await ShiftTemplate.findAll({ where: { TeacherWorkPolicyId: policies.map(p => p.id) }, raw: true }) : []
    return { teacher: { id: teacher.id, name: teacher.name, status: teacher.status }, policies, templates, plans: plans.map(p => ({ ...p, mismatch: effectivePolicy(policies, p.workDate)?.id !== p.TeacherWorkPolicyId })) }
  }
  return { configure, generateTeacher, run, list }
}
function shiftService() { return createShiftService({ ...require('../models'), Op: require('sequelize').Op }) }
module.exports = { createShiftService, shiftService }
