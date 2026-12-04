const { isEnabled, isEffectiveAdmin } = require('../utils/accountLifecycle')
function createWorkforcePendingService({ sequelize, Teacher, TeacherClockCorrection, TeacherLeaveRequest }) {
  async function summary(viewer, { details = false, kind = null, offset = 0, limit = 100 } = {}) {
    if (!isEnabled(viewer) || ![null,'leave','correction','conflict'].includes(kind) || !Number.isSafeInteger(offset) || offset<0 || !Number.isSafeInteger(limit) || limit<1 || limit>100) return null
    const admin = isEffectiveAdmin(viewer)
    const teacher = admin ? null : await Teacher.findOne({ where: { UserId: viewer.id }, attributes: ['id'], raw: true })
    if (!admin && !teacher) return null
    const scope = admin ? {} : { TeacherId: teacher.id }
    const where = { ...scope, status: 'pending' }
    const replacements = admin ? {} : { teacherId: teacher.id }
    // 只輸出計數與場次 ID，不取出請假原因。未處理衝突跨月份持續提醒。
    const from = `FROM Calendars c INNER JOIN TeacherLeaveRequests l ON l.TeacherId=c.TeacherId AND l.startAt<c.endAt AND l.endAt>c.startAt WHERE c.status='scheduled' AND l.status='approved'${admin ? '' : ' AND c.TeacherId=:teacherId'}`
    const [countRows] = await sequelize.query(`SELECT COUNT(DISTINCT c.id) AS total ${from}`, { replacements })
    const corrections = await TeacherClockCorrection.count({ where })
    const leaves = await TeacherLeaveRequest.count({ where })
    const conflicts = Number(countRows[0].total)
    const result = { corrections, leaves, conflicts, hasPending: Boolean(corrections || leaves || conflicts), admin }
    if (details && admin) {
      if (!kind || kind === 'correction') result.correctionRows = await TeacherClockCorrection.findAll({ where, attributes: ['id','TeacherId','workDate'], order: [['workDate','ASC'],['id','ASC']], limit, offset, raw: true })
      if (!kind || kind === 'leave') result.leaveRows = await TeacherLeaveRequest.findAll({ where, attributes: ['id','TeacherId','startAt'], order: [['startAt','ASC'],['id','ASC']], limit, offset, raw: true })
      if (!kind || kind === 'conflict') {
        const [rows] = await sequelize.query(`SELECT DISTINCT c.id,c.TeacherId,c.CourseId,c.startAt ${from} ORDER BY c.startAt,c.id LIMIT :limit OFFSET :offset`, { replacements: {...replacements,limit,offset} })
        result.conflictRows = rows
      }
    }
    return result
  }
  return { summary }
}
function workforcePendingService() { return createWorkforcePendingService(require('../models')) }
module.exports = { createWorkforcePendingService, workforcePendingService }
