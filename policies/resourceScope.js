// 由伺服器認證身分建立查閱範圍；缺少教師關聯時不授權任何學生。
const { getTaipeiDate, isTaipeiDateKey } = require('../utils/date')
const { isEffectiveAdmin, isEnabled } = require('../utils/accountLifecycle')
const { getConfirmedSessionEnrollment } = require('../services/courseSessionEnrollmentRules')

function eligiblePairs(rows, day) {
  const groups = new Map()
  for (const row of rows) {
    if (!['active', 'ended'].includes(row.status) || (row.startsOn && row.startsOn > day) || (row.endsOn && row.endsOn <= day)) continue
    const key = `${row.CourseId}:${row.StudentId}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return [...groups.values()].filter(group => {
    const row = getConfirmedSessionEnrollment(group)
    return row && isTaipeiDateKey(row.startsOn) && (row.endsOn == null || isTaipeiDateKey(row.endsOn))
  }).map(group => group[0])
}

function createResourceScope({ Op, Teacher, Course, Calendar, Enrollment, Attend, MakeupLesson, Student }) {
  return async function resourceScope(viewer, now = new Date()) {
    const scope = { admin: isEffectiveAdmin(viewer), teacherId: null, ownedCourseIds: [], pairs: [], substituteCourseIds: [] }
    if (scope.admin || !isEnabled(viewer) || !Number.isSafeInteger(viewer.id) || viewer.id < 1) return scope
    const teachers = await Teacher.findAll({ attributes: ['id'], where: { UserId: viewer.id }, raw: true, limit: 2 })
    if (teachers.length !== 1) return scope
    scope.teacherId = teachers[0].id
    const [owned, sessions] = await Promise.all([
      Course.findAll({ attributes: ['id', 'isActive'], where: { TeacherId: scope.teacherId }, raw: true }),
      Calendar.findAll({ attributes: ['id', 'CourseId', 'startAt', 'endAt'], where: {
        TeacherId: scope.teacherId, status: 'scheduled', startAt: { [Op.ne]: null }, endAt: { [Op.gt]: now }
      }, include: [{ model: Course, attributes: [], required: true, where: { isActive: true } }], raw: true })
    ])
    scope.ownedCourseIds = owned.map(c => c.id)
    const active = owned.filter(c => c.isActive === true || c.isActive === 1).map(c => c.id)
    const valid = sessions.filter(s => s.startAt instanceof Date && s.endAt instanceof Date && s.startAt < s.endAt && s.endAt > now)
    scope.substituteCourseIds = [...new Set(valid.map(s => s.CourseId))]
    const courseIds = [...new Set([...active, ...scope.substituteCourseIds])]
    const rows = courseIds.length ? await Enrollment.findAll({ attributes: ['CourseId', 'StudentId', 'status', 'startsOn', 'endsOn'], where: { CourseId: courseIds }, raw: true }) : []
    const pairs = eligiblePairs(rows.filter(r => active.includes(r.CourseId)), getTaipeiDate(now)).filter(r => r.status === 'active')
    for (const session of valid.filter(s => !active.includes(s.CourseId))) pairs.push(...eligiblePairs(rows.filter(r => r.CourseId === session.CourseId), getTaipeiDate(session.startAt)))
    if (valid.length) {
      const byId = new Map(valid.map(s => [s.id, s]))
      const makeups = await MakeupLesson.findAll({ attributes: ['TargetCalendarId'], where: { TargetCalendarId: [...byId.keys()], state: 'scheduled' }, include: [{ model: Attend, attributes: ['StudentId'], where: { status: 'excused' }, required: true }], raw: true, nest: true })
      for (const row of makeups) if (row.Attend?.StudentId) pairs.push({ CourseId: byId.get(row.TargetCalendarId).CourseId, StudentId: row.Attend.StudentId })
    }
    const ids = [...new Set(pairs.map(p => p.StudentId))]
    const activeStudents = ids.length ? await Student.findAll({ attributes: ['id'], where: { id: ids, status: 1 }, raw: true }) : []
    const activeIds = new Set(activeStudents.map(s => s.id))
    scope.pairs = pairs.filter(p => activeIds.has(p.StudentId))
    return scope
  }
}
function resourceScope(viewer, now) {
  return createResourceScope({ Op: require('sequelize').Op, ...require('../models') })(viewer, now)
}
function studentIds(scope, courseId) {
  return [...new Set(scope.pairs.filter(p => courseId === undefined || p.CourseId === courseId).map(p => p.StudentId))]
}
function canReadStudent(scope, studentId) { return scope.admin || studentIds(scope).includes(studentId) }
function canReadCourseRoster(scope, courseId) { return scope.admin || scope.ownedCourseIds.includes(courseId) || scope.substituteCourseIds.includes(courseId) }
function studentCourseIds(scope, studentId) { return [...new Set(scope.pairs.filter(p => p.StudentId === studentId).map(p => p.CourseId))] }
module.exports = { createResourceScope, resourceScope, eligiblePairs, studentIds, canReadStudent, canReadCourseRoster, studentCourseIds }
