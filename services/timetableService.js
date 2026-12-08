const { isStandaloneMakeup } = require('../utils/sessionKind')
// 依台北日期、教室、教師或學生查詢課堂與今日點名進度。

const { overlapWhere } = require('../utils/scheduleInterval')
const { canEditScheduledSession } = require('../policies/sessionAccess')
const { canReadTimetableSession } = require('../policies/timetableAccess')
const { Op } = require('sequelize')

const { Calendar, Course, Classroom, Teacher, User, Student, Enrollment, SessionEnrollmentGrant, Attend, MakeupLesson, MakeupAttempt } = require('../models')

const STATUS = require('../constants/courseSessionStatus')
const labels = require('../constants/courseSessionStatusLabels')

const { loadSessionGrantRows, mergeSessionGrants } = require('./sessionEnrollmentGrantRules')
const { getStudentMakeupIds } = require('./makeupService')
const { isMakeupSource } = require('./makeupEligibility')
const {
  getCandidateEnrollmentWhere,
  getConfirmedSessionEnrollment
} = require('./courseSessionEnrollmentRules')

const { parseTaipeiDateTime, getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')

function shiftDay(day, days) {
  const instant = parseTaipeiDateTime(day + 'T12:00')
  return getTaipeiDate(new Date(instant.getTime() + days * 86400000))
}

function rangeFor(day, mode) {
  if (mode === 'month') return require('../utils/monthCalendar').monthRange(day)
  const weekday = new Date(day + 'T12:00:00Z').getUTCDay()
  const start = mode === 'week' ? shiftDay(day, -((weekday + 6) % 7)) : day
  const length = mode === 'week' ? 7 : 1
  return { start, length, end: shiftDay(start, length) }
}

function approvedOn(rows, session) {
  return getConfirmedSessionEnrollment(rows, session)
}

function display(row) {
  const start = formatTaipeiDateTime(row.startAt),
    end = formatTaipeiDateTime(row.endAt)
  return {
    ...row,
    startDay: start?.slice(0, 10),
    time:
      start && end
        ? start.slice(11) + '–' + (start.slice(0, 10) === end.slice(0, 10) ? end.slice(11) : end)
        : '時間待補',
    courseName: isStandaloneMakeup(row) ? `獨立免費補課（${row.Course?.name || "原課程"}）` : row.Course?.name,
    roomName: row.Classroom?.name || '尚未指定教室',
    teacherName: row.Teacher?.name,
    teacherNo: row.Teacher?.User?.userNo,
    substitute: Boolean(row.Course?.TeacherId && row.TeacherId !== row.Course.TeacherId),
    label: labels[row.status] || '時間待補',
    cancelled: row.status === STATUS.CANCELLED,
    canMove: !isStandaloneMakeup(row) && canEditScheduledSession(row),
    roster: '/cramschool/attend/courses/' + row.CourseId + '/calendar/' + row.id + '/students'
  }
}

const associations = [
  { model: Course, attributes: ['name', 'courseNo', 'TeacherId'] },
  { model: Teacher, attributes: ['name', 'UserId'], include: [{model:User,attributes:['userNo'],required:false}] },
  { model: Classroom, attributes: ['name'] }
]

async function getSchedule({ day, mode, courseId, teacherId, classroomId, studentId, userId, home = false, metadataOnly = false, accessScope, viewScope = 'teaching' }) {
  const range = rangeFor(day, mode)
  const visibleToViewer = row => !accessScope || canReadTimetableSession(accessScope, row, { mode, studentId, viewScope })
  const scoped = {}
  if (courseId) scoped.CourseId = courseId
  if (teacherId) scoped.TeacherId = teacherId
  if (classroomId) scoped.ClassroomId = classroomId
  const include = associations.map(item =>
    item.model === Teacher && userId ? { ...item, where: { UserId: userId }, required: true } : item
  )
  const startAt = parseTaipeiDateTime(range.start + 'T00:00')
  const endAt = parseTaipeiDateTime(range.end + 'T00:00')
  const makeups = studentId ? await getStudentMakeupIds(studentId, startAt, endAt) : new Set()
  const membership = new Map()
  if (studentId) {
    const rows = await Enrollment.findAll({
      where: {
        StudentId: studentId,
        ...(courseId && { CourseId: courseId })
      },
      raw: true
    })
    for (const row of rows) {
      if (!membership.has(row.CourseId)) membership.set(row.CourseId, [])
      membership.get(row.CourseId).push(row)
    }
    scoped[Op.and] = [{ [Op.or]: [{ CourseId: [...membership.keys()] }, { id: [...makeups] }] }]
  }
  const where = {
    ...scoped,
    ...overlapWhere(Op, { startAt, endAt })
  }
  const attributes = metadataOnly ? ['id', 'CourseId', 'TeacherId', 'ClassroomId', 'startAt', 'endAt', 'status', 'date', 'sessionKind', 'version'] : undefined
  const rows = await Calendar.findAll({
    ...(attributes ? { attributes } : {}),
    where,
    include,
    order: [
      ['startAt', 'ASC'],
      ['id', 'ASC']
    ],
    raw: true,
    nest: true
  })
  const grants = studentId ? await loadSessionGrantRows({ SessionEnrollmentGrant, Enrollment }, Op, rows.filter(visibleToViewer).map(row=>row.id), {studentId}) : []
  const visible = (row, date) =>
    !studentId || makeups.has(row.id) || (!isStandaloneMakeup(row) && approvedOn(mergeSessionGrants(membership.get(row.CourseId) || [], grants, row), date))
  const sessions = rows
    .filter(row => visibleToViewer(row) && visible(row, row.startAt))
    .map(row => {
      const session = display(row)
      return makeups.has(row.id) ? { ...session, label: '補課 · ' + session.label } : session
    })
  const legacy = home
    ? []
    : await Calendar.findAll({
        ...(attributes ? { attributes } : {}),
        where: {
          ...scoped,
          [Op.or]: [{ startAt: null }, { endAt: null }],
          date: { [Op.gte]: range.start, [Op.lt]: range.end }
        },
        include,
        order: [
          ['date', 'ASC'],
          ['id', 'ASC']
        ],
        raw: true,
        nest: true
      })
  return { range, sessions, legacy: legacy.filter(row => visibleToViewer(row) && visible(row, row.date)).map(display) }
}

async function filterOptions(scope, ownOnly = false, { classOnly = false, studentId } = {}) {
  if (!scope || (!scope.admin && (!Number.isSafeInteger(scope.teacherId) || scope.teacherId < 1))) return { courses: [], teachers: [], rooms: [], students: [] }
  const { studentIds, leftMakeupIds } = require('../policies/resourceScope')
  const studentCourses = !scope.admin && studentId !== undefined ? require('../policies/resourceScope').studentCourseIds(scope, studentId) : null
  let allowedCourses = classOnly ? (scope.activeOwnedCourseIds || []).filter(id => !studentCourses || studentCourses.includes(id)) : studentCourses
  // In teaching mode the dropdown must not advertise unrelated course names.
  // Keep room-only metadata and admin filters as before; actual rows retain the existing policy.
  if (!scope.admin && ownOnly) {
    const assignments = await Calendar.findAll({ attributes: ['CourseId'], where: { TeacherId: scope.teacherId }, group: ['CourseId'], raw: true })
    allowedCourses = [...new Set(assignments.map(row => row.CourseId).filter(Number.isSafeInteger))].filter(id => !allowedCourses || allowedCourses.includes(id))
  }
  const [courses, teachers, rooms, students] = await Promise.all(
    [Course, Teacher, Classroom, Student].map(model =>
      model.findAll({
        attributes: ['id', 'name', ...(model === Student ? ['studentNo'] : model === Classroom ? ['isActive'] : [])],
        ...(model === Student && !scope.admin ? { where: { id: studentIds(scope), status: 1 } } : {}),
        ...(model === Teacher && ownOnly ? { where: { id: scope.teacherId || 0 } } : {}),
        ...(model === Course && allowedCourses ? { where: { id: allowedCourses } } : {}),
        order: [
          ['name', 'ASC'],
          ['id', 'ASC']
        ],
        raw: true
      })
    )
  )
  const left = !scope.admin && studentId && leftMakeupIds(scope).includes(studentId) ? await Student.findAll({attributes:['id','name','studentNo'],where:{id:studentId,status:2},raw:true}) : []
  return { courses, teachers, rooms, students:[...students,...left] }
}

async function getTodaySessions(user) {
  const day = getTaipeiDate()
  const scope = await require('../policies/resourceScope').resourceScope(user)
  if (!scope.admin && !scope.teacherId) return []
  const { sessions } = await getSchedule({
    day,
    mode: 'day',
    teacherId: scope.admin ? undefined : scope.teacherId,
    home: true
  })
  if (!sessions.length) return []
  const [enrollments, attendance, makeups, attempts, grants] = await Promise.all([
    Enrollment.findAll({
      where: {
        CourseId: [...new Set(sessions.map(row => row.CourseId))],
        [Op.or]: [...new Set(sessions.map(row => row.startDay))].map(day => getCandidateEnrollmentWhere(day, Op))
      },
      raw: true
    }),
    Attend.findAll({
      attributes: ['CalendarId', 'StudentId'],
      where: { CalendarId: sessions.map(row => row.id) },
      raw: true
    }),
    MakeupLesson.findAll({where:{TargetCalendarId:sessions.map(row=>row.id),state:{[Op.in]:['scheduled','completed']}},attributes:['id','TargetCalendarId','version','unexcusedApproved'],include:[{model:Attend,attributes:['StudentId','status'],required:false}],raw:true,nest:true}),
    MakeupAttempt.findAll({where:{CalendarId:sessions.map(row=>row.id)},attributes:['CalendarId','MakeupLessonId','assignmentVersion','state','activeMarker','attendanceStatus'],raw:true}),
    loadSessionGrantRows({SessionEnrollmentGrant,Enrollment},Op,sessions.map(row=>row.id))
  ])
  return sessions.map(row => {
    const expected = new Map()
    for (const entry of (isStandaloneMakeup(row) ? [] : mergeSessionGrants(enrollments.filter(entry => entry.CourseId === row.CourseId), grants, row))) {
      if (!expected.has(entry.StudentId)) expected.set(entry.StudentId, [])
      expected.get(entry.StudentId).push(entry)
    }
    const marked = new Set(
      attendance.filter(entry => entry.CalendarId === row.id).map(entry => entry.StudentId)
    )
    const count = [...expected].filter(
      ([id, rows]) => approvedOn(rows, row.startAt) && !marked.has(id)
    ).length
    const assigned=makeups.filter(m=>m.TargetCalendarId===row.id)
    const completedCount=attempts.filter(a=>a.CalendarId===row.id&&['completed','missed'].includes(a.state)).length
    const makeupPending=assigned.filter(m=>!isMakeupSource(m)||!attempts.some(a=>a.CalendarId===row.id&&a.MakeupLessonId===m.id&&a.assignmentVersion===m.version&&a.activeMarker===1&&['present','excused','absent'].includes(a.attendanceStatus))).length
    const pending=count+makeupPending
    return {
      ...row,
      attendanceText: row.cancelled || row.status===STATUS.COMPLETED
        ? row.label
        : pending
          ? '待點或核對 ' + pending + ' 位'
          : marked.size || assigned.length || completedCount
            ? '已點名'
            : '尚無可點名學生'
    }
  })
}
function getSessionForEdit(courseId, sessionId) {
  return Calendar.findOne({ where: { id: sessionId, CourseId: courseId, sessionKind:'regular' }, raw: true })
}

module.exports = { getSessionForEdit, getSchedule, filterOptions, getTodaySessions, shiftDay }
