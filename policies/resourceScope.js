const { retainedMakeupPair } = require('./retainedMakeupAccess')
const { isStandaloneMakeup } = require('../utils/sessionKind')
// 由伺服器認證身分建立查閱範圍；缺少教師關聯時不授權任何學生。
const { isEffectiveAdmin, isEnabled } = require('../utils/accountLifecycle')
const { loadSessionGrantRows, mergeSessionGrants } = require('../services/sessionEnrollmentGrantRules')
const { currentMemberships } = require('../services/currentEnrollmentRules')
const { getConfirmedSessionEnrollment, ENROLLMENT_PERIOD_FIELDS } = require('../services/courseSessionEnrollmentRules')
const { isMakeupSource } = require('../services/makeupEligibility')
const { hasSessionPersonalAccess, ATTENDANCE_MARGIN_MS, STUDENT_ACCESS_LEAD_MS } = require('./sessionAccess')

function eligiblePairs(rows, day) {
  const groups = new Map()
  for (const row of rows) {
    const key = `${row.CourseId}:${row.StudentId}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return [...groups.values()].map(group => getConfirmedSessionEnrollment(group, day)).filter(Boolean)
}

function createResourceScope({ Op, Teacher, Course, Calendar, Enrollment, SessionEnrollmentGrant, Attend, MakeupLesson, MakeupAttempt, TuitionLeaveReview, TuitionBillItem, Student }) {
  return async function resourceScope(viewer, now = new Date()) {
    const scope = { admin: isEffectiveAdmin(viewer), teacherId: null, ownedCourseIds: [], activeOwnedCourseIds: [], pairs: [], leftMakeupPairs: [], substituteCourseIds: [] }
    if (scope.admin || !isEnabled(viewer) || !Number.isSafeInteger(viewer.id) || viewer.id < 1) return scope
    const teachers = await Teacher.findAll({ attributes: ['id'], where: { UserId: viewer.id }, raw: true, limit: 2 })
    if (teachers.length !== 1) return scope
    scope.teacherId = teachers[0].id
    const [owned, sessions] = await Promise.all([
      Course.findAll({ attributes: ['id', 'isActive'], where: { TeacherId: scope.teacherId }, raw: true }),
      Calendar.findAll({ attributes: ['id', 'CourseId', 'TeacherId', 'startAt', 'endAt', 'status', 'sessionKind', 'version'], where: {
        TeacherId: scope.teacherId, status: 'scheduled', startAt: { [Op.ne]: null, [Op.lte]: new Date(now.getTime() + STUDENT_ACCESS_LEAD_MS) }, endAt: { [Op.gt]: new Date(now.getTime() - ATTENDANCE_MARGIN_MS) }
      }, include: [{ model: Course, attributes: [], required: true, where: { isActive: true } }], raw: true })
    ])
    scope.ownedCourseIds = owned.map(c => c.id)
    const active = owned.filter(c => c.isActive === true || c.isActive === 1).map(c => c.id)
    scope.activeOwnedCourseIds = active
    const valid = sessions.filter(s => hasSessionPersonalAccess(scope, s, now))
    scope.substituteCourseIds = [...new Set(valid.filter(s=>!isStandaloneMakeup(s)).map(s => s.CourseId))]
    const courseIds = [...new Set([...active, ...scope.substituteCourseIds])]
    const rows = courseIds.length ? await Enrollment.findAll({ attributes: ['id', 'CourseId', 'StudentId', ...ENROLLMENT_PERIOD_FIELDS], where: { CourseId: courseIds }, raw: true }) : []
    const pairs = currentMemberships(rows.filter(r => active.includes(r.CourseId)), now).map(r => ({ ...r, access: 'owner' }))
    const formalSessions = valid.filter(s => !isStandaloneMakeup(s))
    const grants = await loadSessionGrantRows({SessionEnrollmentGrant,Enrollment},Op,formalSessions.map(s=>s.id))
    for (const session of formalSessions) {
      const scopedRows = mergeSessionGrants(rows.filter(r => r.CourseId === session.CourseId), grants, session)
      const eligible = eligiblePairs(scopedRows, session.startAt)
      // 記錄場次來源；不得把單堂授權提升為負責教師的個資權限。
      pairs.push(...eligible.map(r => ({ ...r, access: 'session', calendarId: session.id })))
    }
    let makeups = []
    if (valid.length) {
      const byId = new Map(valid.map(s => [s.id, s]))
      makeups = await MakeupLesson.findAll({ attributes: ['id','AttendId','TargetCalendarId','state','version','unexcusedApproved'], where: { TargetCalendarId: [...byId.keys()], state: 'scheduled' }, include: [{ model: Attend, attributes: ['id','StudentId','status','version','CalendarId','EnrollmentId'], where: { status: ['excused', 'absent'] }, required: true }], raw: true, nest: true })

    }
    // A scheduled makeup alone is not proof of student eligibility. Validate
    // source attendance, compensation, target roster and attempt for BOTH statuses.
    const candidates = makeups.filter(m => isMakeupSource(m) && Number.isSafeInteger(m.Attend?.StudentId))
    const ids = [...new Set([...pairs.map(p => p.StudentId), ...candidates.map(m => m.Attend.StudentId)])]
    const activeStudents = ids.length ? await Student.findAll({ attributes: ['id'], where: { id: ids, status: 1 }, raw: true }) : []
    const activeIds = new Set(activeStudents.map(s => s.id))
    scope.pairs = pairs.filter(p => activeIds.has(p.StudentId))
    const remaining = [...new Set(candidates.map(m => m.Attend.StudentId).filter(id => !activeIds.has(id)))]
    const left = remaining.length ? await Student.findAll({attributes:['id'],where:{id:remaining,status:2},raw:true}) : []
    const leftIds = new Set(left.map(s => s.id))
    for (const lesson of candidates) {
      const id = lesson.Attend.StudentId
      if (!activeIds.has(id) && !leftIds.has(id)) continue
      const pair = await retainedMakeupPair({Calendar,Course,Attend,Enrollment,SessionEnrollmentGrant,MakeupLesson,MakeupAttempt,TuitionLeaveReview,TuitionBillItem},Op,scope,lesson,valid.find(s=>s.id===lesson.TargetCalendarId),now)
      if (!pair) continue
      if (activeIds.has(id)) scope.pairs.push({...pair,retainedMakeup:false,verifiedMakeup:true})
      else scope.leftMakeupPairs.push(pair)
    }
    return scope
  }
}
function resourceScope(viewer, now) {
  return createResourceScope({ Op: require('sequelize').Op, ...require('../models') })(viewer, now)
}
function studentIds(scope, courseId) {
  return [...new Set(scope.pairs.filter(p => courseId === undefined || p.CourseId === courseId).map(p => p.StudentId))]
}
function leftMakeupIds(scope, courseId) { return [...new Set((scope.leftMakeupPairs || []).filter(p => courseId === undefined || p.CourseId === courseId).map(p => p.StudentId))] }
function canReadStudent(scope, studentId) { return scope.admin || studentIds(scope).includes(studentId) || leftMakeupIds(scope).includes(studentId) }
function canReadCourseRoster(scope, courseId) { return scope.admin || scope.ownedCourseIds.includes(courseId) || scope.substituteCourseIds.includes(courseId) }
function studentCourseIds(scope, studentId) { return [...new Set([...scope.pairs,...(scope.leftMakeupPairs || [])].filter(p => p.StudentId === studentId).map(p => p.CourseId))] }
module.exports = { createResourceScope, resourceScope, eligiblePairs, studentIds, leftMakeupIds, canReadStudent, canReadCourseRoster, studentCourseIds }
