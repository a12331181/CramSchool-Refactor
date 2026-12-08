// 以有效選課與已核准補課找出跨班重疊的學生；不推測缺漏的歷史選課。
const { Op } = require('sequelize')
const { Enrollment, SessionEnrollmentGrant, Calendar, Student, Course, MakeupLesson, Attend } = require('../models')
const STATUS = require('../constants/courseSessionStatus')
const { loadSessionEnrollments } = require('./sessionEnrollmentGrantRules')
const { resolveSessionRoster, loadSessionMakeups } = require('./sessionRosterRules')
const { formatTaipeiDateTime } = require('../utils/date')
const { rosterKey } = require('./rosterVersion')
const { overlapWhere } = require('../utils/scheduleInterval')

async function readRoster(session, transaction, studentIds) {
  const enrollments = await loadSessionEnrollments({Enrollment,SessionEnrollmentGrant},Op,session,{transaction})
  const makeups = await loadSessionMakeups({ MakeupLesson, Attend }, session.id, Op, transaction)
  const attends = session.id ? await Attend.findAll({where:{CalendarId:session.id,StudentId:{[Op.in]:studentIds}},raw:true,transaction}) : []
  return {...resolveSessionRoster({enrollments,makeups,attends,startAt:session.startAt}),enrollments,makeups}
}
async function findStudentConflicts(courseId, slots, transaction) {
  const results = []
  for (const slot of slots) {
    const others = await Calendar.findAll({ attributes: ['id', 'CourseId', 'startAt', 'endAt', 'version', 'sessionKind', 'status', 'TeacherId'],
      include: [{ model: Course, attributes: ['name'], required:false }], where: { CourseId: { [Op.ne]: courseId },
        ...overlapWhere(Op, slot), status: { [Op.in]: [STATUS.SCHEDULED, STATUS.COMPLETED] } }, order: [['id', 'ASC']], raw: true, nest: true, transaction })
    if (!others.length) continue
    // The edited regular session has already been checked for attendance and
    // makeup links by calendarService. Use the proposed time, never its old grant.
    const proposed = {CourseId:courseId,startAt:slot.startAt,endAt:slot.endAt,status:STATUS.SCHEDULED}
    const ours = await readRoster(proposed,transaction,[])
    if (ours.orphanCount) return {requiresReview:true}
    if (!ours.entries.length) continue
    const ourIds = ours.entries.map(row=>row.studentId).sort((a,b)=>a-b)
    for (const other of others) {
      const theirs = await readRoster(other,transaction,ourIds)
      if (theirs.orphanCount) return {requiresReview:true}
      const byId = new Map(theirs.entries.map(row=>[row.studentId,row]))
      for (const id of ourIds) {
        const entry = byId.get(id)
        if (!entry) continue
        if (entry.needsReview || ours.entries.find(row=>row.studentId===id).needsReview) return {requiresReview:true}
        results.push({ studentId:id, calendarId:other.id,version:other.version,
          course:other.Course?.name || `課程 #${other.CourseId}`,start:other.startAt.toISOString(),end:other.endAt.toISOString(),requested:slot.startAt.toISOString(),
          proposedRoster:rosterKey(proposed,id,ours.enrollments,ours.makeups),existingRoster:rosterKey(other,id,theirs.enrollments,theirs.makeups) })
      }
    }
  }
  if (!results.length) return null
  const students = await Student.findAll({ attributes: ['id', 'name'], where: { id: [...new Set(results.map(row => row.studentId))] }, raw: true, transaction })
  const names = new Map(students.map(row => [row.id, row.name]))
  return { evidence: results, conflicts: results.map(row => ({ ...row, name: names.get(row.studentId),
    start: formatTaipeiDateTime(new Date(row.start)), end: formatTaipeiDateTime(new Date(row.end)), requested: formatTaipeiDateTime(new Date(row.requested)) })) }
}
module.exports = { findStudentConflicts }
