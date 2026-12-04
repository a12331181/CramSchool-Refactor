const { runWriteTransaction } = require('../utils/writeTransaction')
const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { isEnabled, isEffectiveAdmin } = require('../utils/accountLifecycle')
const { validId, validDate, permitsClock } = require('../utils/workPolicy')
const { isRequestKey } = require('../utils/writeRequest')
const { getTaipeiDate, parseTaipeiDateTime } = require('../utils/date')
const { TYPES, analyzeEvents } = require('../utils/teacherClock')
const STATUS = require('../constants/teacherStatus')
function createTeacherClockService({ sequelize, User, Teacher, TeacherClockEvent, TeacherShift, TeacherWorkPolicy, now = () => new Date() }) {
  const dayEvents = (teacherId, day, opts = {}) => TeacherClockEvent.findAll({ ...opts, where: { TeacherId: teacherId, workDate: day }, order: [['occurredAt', 'ASC'], ['id', 'ASC']], raw: true })
  async function clock({ actor, kind, requestKey }) {
    if (!actor || !validId(actor.id) || !validId(actor.sessionVersion) || !TYPES.includes(kind) || !isRequestKey(requestKey)) return { ok: false, code: 'INVALID_CLOCK' }
    return runWriteTransaction(sequelize, {}, async transaction => {
      await lockScheduleWrites(sequelize, transaction)
      const opts = { transaction, lock: transaction.LOCK.UPDATE }
      const user = await User.findByPk(actor.id, opts)
      if (!isEnabled(user) || user.sessionVersion !== actor.sessionVersion) return { ok: false, code: 'FORBIDDEN' }
      const teacher = await Teacher.findOne({ ...opts, where: { UserId: actor.id } })
      if (!teacher) return { ok: false, code: 'FORBIDDEN' }
      const existing = await TeacherClockEvent.findOne({ ...opts, where: { TeacherId: teacher.id, requestKey } })
      if (existing) return existing.kind === kind ? { ok: true, id: existing.id, day: existing.workDate, replay: true } : { ok: false, code: 'KEY_CONFLICT' }
      if (teacher.status !== STATUS.ACTIVE) return { ok: false, code: 'FORBIDDEN' }
      const occurredAt = now(), workDate = getTaipeiDate(occurredAt)
      const policies = await TeacherWorkPolicy.findAll({ ...opts, where: { TeacherId: teacher.id }, raw: true })
      if (!permitsClock(policies, workDate)) return { ok: false, code: 'CLOCK_POLICY_REQUIRED' }
      const events = await dayEvents(teacher.id, workDate, opts)
      const flags = []
      const analysis = analyzeEvents([...events, { kind, occurredAt }], workDate)
      if (analysis.issues.some(i => i.code === 'INVALID_SEQUENCE' && i.eventId === null)) flags.push('INVALID_SEQUENCE')
      const shift = await TeacherShift.findOne({ ...opts, where: { TeacherId: teacher.id, workDate } })
      const minute = (occurredAt - parseTaipeiDateTime(`${workDate}T00:00`)) / 60000
      if (!shift?.segments?.length) flags.push('NO_PLANNED_SHIFT')
      else if (!shift.segments.some(s => s.start <= minute && minute <= s.end)) flags.push('OUTSIDE_SHIFT')
      const row = await TeacherClockEvent.create({ TeacherId: teacher.id, actorId: actor.id, workDate, kind, occurredAt, requestKey, flags }, { transaction })
      return { ok: true, id: row.id, day: workDate, flags }
    })
  }
  async function list(teacherId, day, viewer) {
    if (!validId(teacherId) || !validDate(day) || !isEnabled(viewer)) return null
    const teacher = await Teacher.findByPk(teacherId, { attributes: ['id', 'name', 'UserId', 'status'], raw: true })
    if (!teacher || (!isEffectiveAdmin(viewer) && teacher.UserId !== viewer.id)) return null
    const events = await dayEvents(teacherId, day)
    const canClock = teacher.UserId === viewer.id && teacher.status === STATUS.ACTIVE && day === getTaipeiDate(now()) &&
      permitsClock(await TeacherWorkPolicy.findAll({ where: { TeacherId: teacher.id }, raw: true }), day)
    return { teacher: { id: teacher.id, name: teacher.name, status: teacher.status }, events, analysis: analyzeEvents(events, day), canClock }
  }
  return { clock, list, dayEvents }
}
function teacherClockService() {
  const models = require('../models')
  require('../utils/workforceUtc').assertWorkforceUtc(models.sequelize)
  return createTeacherClockService(models)
}
module.exports = { createTeacherClockService, teacherClockService }
