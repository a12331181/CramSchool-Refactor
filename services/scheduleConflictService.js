const { isStandaloneMakeup } = require('../utils/sessionKind')
// 以有效選課與已核准補課找出跨班重疊的學生；不推測缺漏的歷史選課。
const { Op } = require('sequelize')
const { Enrollment, Calendar, Student, Course, MakeupLesson, Attend } = require('../models')
const STATUS = require('../constants/courseSessionStatus')
const { getCandidateEnrollmentWhere } = require('./courseSessionEnrollmentRules')
const { resolveSessionRoster, loadSessionMakeups } = require('./sessionRosterRules')
const { formatTaipeiDateTime } = require('../utils/date')
const { overlapWhere } = require('../utils/scheduleInterval')

async function rosterIds(courseId, startAt, calendarId, transaction, session) {
  const rows = isStandaloneMakeup(session) ? [] : await Enrollment.findAll({ where: { CourseId: courseId, ...getCandidateEnrollmentWhere(startAt, Op) }, raw: true, transaction })
  const makeups = await loadSessionMakeups({ MakeupLesson, Attend }, calendarId, Op, transaction)
  const roster = resolveSessionRoster({ enrollments: rows, makeups, startAt })
  // 已排補課即使資格待核對仍保守列入衝堂提醒，不把它當作正式出席資格。
  return new Set(roster.entries.filter(row => row.formalEnrollment || row.makeups.length).map(row => row.studentId))
}
async function findStudentConflicts(courseId, slots, transaction, editingId) {
  const results = []
  for (const slot of slots) {
    const others = await Calendar.findAll({ attributes: ['id', 'CourseId', 'startAt', 'endAt', 'version', 'sessionKind'],
      include: [{ model: Course, attributes: ['name'] }], where: { CourseId: { [Op.ne]: courseId },
        ...overlapWhere(Op, slot), status: { [Op.in]: [STATUS.SCHEDULED, STATUS.COMPLETED] } }, order: [['id', 'ASC']], raw: true, nest: true, transaction })
    if (!others.length) continue
    const ours = await rosterIds(courseId, slot.startAt, editingId, transaction)
    if (!ours.size) continue
    for (const other of others) {
      const theirs = await rosterIds(other.CourseId, other.startAt, other.id, transaction, other)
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
