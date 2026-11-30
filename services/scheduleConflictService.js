// 以有效選課與已核准補課找出跨班重疊的學生；不推測缺漏的歷史選課。
const { Op } = require('sequelize')
const { Enrollment, Calendar, Student, Course, MakeupLesson, Attend } = require('../models')
const STATUS = require('../constants/courseSessionStatus')
const { getCandidateEnrollmentWhere, getConfirmedSessionEnrollment } = require('./courseSessionEnrollmentRules')
const { getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')
const { overlapWhere } = require('../utils/scheduleInterval')

async function rosterIds(courseId, startAt, calendarId, transaction) {
  const rows = await Enrollment.findAll({ where: { CourseId: courseId, ...getCandidateEnrollmentWhere(getTaipeiDate(startAt)) }, raw: true, transaction })
  const grouped = new Map()
  for (const row of rows) {
    if (!grouped.has(row.StudentId)) grouped.set(row.StudentId, [])
    grouped.get(row.StudentId).push(row)
  }
  const ids = new Set([...grouped].filter(([, group]) => getConfirmedSessionEnrollment(group)).map(([id]) => id))
  if (calendarId) {
    const makeups = await MakeupLesson.findAll({ attributes: ['id'], where: { TargetCalendarId: calendarId, state: { [Op.in]: ['scheduled', 'completed'] } },
      include: [{ model: Attend, attributes: ['StudentId'], where: { status: 'excused' }, required: true }], raw: true, nest: true, transaction })
    for (const row of makeups) if (row.Attend?.StudentId) ids.add(row.Attend.StudentId)
  }
  return ids
}
async function findStudentConflicts(courseId, slots, transaction, editingId) {
  const results = []
  for (const slot of slots) {
    const others = await Calendar.findAll({ attributes: ['id', 'CourseId', 'startAt', 'endAt', 'version'],
      include: [{ model: Course, attributes: ['name'] }], where: { CourseId: { [Op.ne]: courseId },
        ...overlapWhere(Op, slot), status: { [Op.in]: [STATUS.SCHEDULED, STATUS.COMPLETED] } }, order: [['id', 'ASC']], raw: true, nest: true, transaction })
    if (!others.length) continue
    const ours = await rosterIds(courseId, slot.startAt, editingId, transaction)
    if (!ours.size) continue
    for (const other of others) {
      const theirs = await rosterIds(other.CourseId, other.startAt, other.id, transaction)
      for (const id of [...ours].sort((a, b) => a - b)) if (theirs.has(id)) results.push({ studentId: id, calendarId: other.id, version: other.version,
        course: other.Course.name, start: other.startAt.toISOString(), end: other.endAt.toISOString(), requested: slot.startAt.toISOString() })
    }
  }
  if (!results.length) return null
  const students = await Student.findAll({ attributes: ['id', 'name'], where: { id: [...new Set(results.map(row => row.studentId))] }, raw: true, transaction })
  const names = new Map(students.map(row => [row.id, row.name]))
  return { evidence: results, conflicts: results.map(row => ({ ...row, name: names.get(row.studentId),
    start: formatTaipeiDateTime(new Date(row.start)), end: formatTaipeiDateTime(new Date(row.end)), requested: formatTaipeiDateTime(new Date(row.requested)) })) }
}
module.exports = { findStudentConflicts }
