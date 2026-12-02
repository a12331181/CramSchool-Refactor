const { isStandaloneMakeup } = require('../utils/sessionKind')
const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
// 依授課權限與選課有效日期讀寫點名，記錄更正前後的狀態。

const { Op, col } = require('sequelize')
const { isWritableVersion } = require('../utils/writeRequest')

const { User, Course, Teacher, Calendar, Enrollment, Student, Attend, AuditLog, MakeupLesson, MakeupAttempt, TuitionLeaveReview, TuitionBillItem, sequelize } = require('../models')

const { rosterKey } = require('./rosterVersion')
const { resolveSessionRoster, loadSessionMakeups } = require('./sessionRosterRules')
const { resolutionVersion } = require('./makeupAttemptRules')
const { isMakeupSource } = require('./makeupEligibility')
const { STATES } = require('../constants/makeup')
const { readCompensation } = require('./absenceCompensationRules')
const ATTEND_STATUS = require('../constants/attendStatus')
const COURSE_SESSION_STATUS = require('../constants/courseSessionStatus')

const { getCandidateEnrollmentWhere, getConfirmedSessionEnrollment, ENROLLMENT_PERIOD_FIELDS } = require('./courseSessionEnrollmentRules')
const { getTeacherAccountInclude } = require('./teacherService')
const { isEnabled, isEffectiveAdmin, readReason } = require('../utils/accountLifecycle')
const { attendancePermissions, validSession } = require('../policies/sessionAccess')

const { getTaipeiDate, getTaipeiMonthRange } = require('../utils/date')

async function getAttendanceViewer(userId, { transaction, sessionVersion } = {}) {
  const locked = transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {}
  const user = await User.findByPk(userId, { ...locked, attributes: ['id', 'isAdmin', 'isActive', 'sessionVersion'], raw: true })
  if (!isEnabled(user) || (transaction && (!Number.isSafeInteger(sessionVersion) || sessionVersion < 1 || user.sessionVersion !== sessionVersion))) return null
  if (isEffectiveAdmin(user)) return { userId: user.id, isAdmin: true }
  const teachers = await Teacher.findAll({ ...locked, attributes: ['id'], where: { UserId: userId }, raw: true, limit: 2 })
  return teachers.length === 1 ? { userId: user.id, teacherId: teachers[0].id, isAdmin: false } : null
}

function getVisibleTeacherJoin({ teacherId, isAdmin }, attributes = []) {
  return {
    model: Teacher,
    attributes,
    ...(attributes.includes('name') ? { include: [getTeacherAccountInclude()] } : {}),
    ...(isAdmin ? {} : { where: { id: teacherId } }),
    required: true
  }
}

function getFormalSessionWhere() {
  return {
    status: { [Op.in]: Object.values(COURSE_SESSION_STATUS) },
    startAt: { [Op.ne]: null },
    endAt: { [Op.ne]: null }
  }
}

function getVisibleSessionJoin(viewer) {
  return {
    model: Calendar,
    attributes: [],
    where: getFormalSessionWhere(),
    include: [getVisibleTeacherJoin(viewer)],
    required: true
  }
}

async function getAttendanceHome({ userId, limit, offset }) {
  const viewer = await getAttendanceViewer(userId)
  if (!viewer) return { courses: [], count: 0, isAdmin: false }

  const accessQuery = {
    include: [getVisibleSessionJoin(viewer)]
  }
  const [courses, count] = await Promise.all([
    Course.findAll({
      ...accessQuery,
      attributes: ['id', 'courseNo', 'name'],
      group: [col('Course.id'), col('Course.courseNo'), col('Course.name')],
      order: [['name', 'ASC'], ['id', 'ASC']],
      subQuery: false,
      limit,
      offset,
      raw: true
    }),
    Course.count({ ...accessQuery, distinct: true, col: 'id' })
  ])
  return { courses, count, isAdmin: viewer.isAdmin }
}

async function getCourseAttendanceSessions({ courseId, userId, month, status, page, pageSize }) {
  const range = month === '' ? null : getTaipeiMonthRange(month)
  if (month !== '' && !range) return { ok: false, code: 'INVALID_MONTH' }
  if (status !== '' && !Object.values(COURSE_SESSION_STATUS).includes(status)) {
    return { ok: false, code: 'INVALID_STATUS' }
  }

  const viewer = await getAttendanceViewer(userId)
  if (!viewer) return { ok: false, code: 'COURSE_NOT_AVAILABLE' }

  // Course visibility does not depend on a filter matching any rows.
  const course = await Course.findOne({
    attributes: ['id', 'courseNo', 'name'],
    where: { id: courseId },
    ...(viewer.isAdmin ? {} : { include: [getVisibleSessionJoin(viewer)] }),
    subQuery: false,
    raw: true
  })
  if (!course) return { ok: false, code: 'COURSE_NOT_AVAILABLE' }

  const where = { ...getFormalSessionWhere(), CourseId: courseId }
  if (status) where.status = status
  if (range) where.startAt = { [Op.gte]: range.monthStartAt, [Op.lt]: range.nextMonthStartAt }

  const { rows, count } = await Calendar.findAndCountAll({
    attributes: ['id', 'startAt', 'endAt', 'status', 'content', 'sessionKind'],
    where,
    include: [getVisibleTeacherJoin(viewer, ['name'])],
    order: [['startAt', 'DESC'], ['id', 'DESC']],
    limit: pageSize,
    offset: (page - 1) * pageSize,
    raw: true,
    nest: true
  })

  return { ok: true, course, rows, count, isAdmin: viewer.isAdmin }
}

async function getAttendanceRoster({ courseId, calendarId, userId }) {
  const viewer = await getAttendanceViewer(userId)
  if (!viewer) return null

  const calendar = await Calendar.findOne({
    attributes: ['id', 'CourseId', 'TeacherId', 'startAt', 'endAt', 'status', 'content', 'sessionKind', 'version'],
    where: {
      id: calendarId,
      CourseId: courseId,
      status: {
        [Op.in]: [
          COURSE_SESSION_STATUS.SCHEDULED,
          COURSE_SESSION_STATUS.COMPLETED
        ]
      }
    },
    include: [
      getVisibleTeacherJoin(viewer, ['UserId']),
      {
        model: Course,
        attributes: ['id', 'courseNo', 'name', 'isActive'],
        required: true
      }
    ],
    raw: true,
    nest: true
  })

  if (!validSession(calendar) || (!viewer.isAdmin && calendar.TeacherId !== viewer.teacherId)) {
    return null
  }

  const calendarDate = getTaipeiDate(calendar.startAt)

  const enrollments = isStandaloneMakeup(calendar) ? [] : await Enrollment.findAll({
    attributes: ['id', 'StudentId', ...ENROLLMENT_PERIOD_FIELDS],
    where: {
      CourseId: courseId,
      ...getCandidateEnrollmentWhere(calendar.startAt, Op)
    },
    raw: true
  })

  const attends = await Attend.findAll({
    attributes: ['id', 'StudentId', 'EnrollmentId', 'status', 'reason', 'version'],
    where: { CalendarId: calendarId }, raw: true
  })
  const makeupRows = await loadSessionMakeups({ MakeupLesson, Attend }, calendarId, Op)
  const roster = resolveSessionRoster({ enrollments, attends, makeups: makeupRows, startAt: calendar.startAt })
  const attemptRows = makeupRows.some(m=>Number.isSafeInteger(m.id)) ? await MakeupAttempt.findAll({where:{CalendarId:calendarId,activeMarker:1},raw:true}) : []
  const permissions = attendancePermissions(viewer,calendar,calendar.Course.isActive)
  const formalRows = roster.entries.filter(row => row.formalCandidate && (viewer.isAdmin || (!isStandaloneMakeup(calendar) && (row.formalEnrollment || row.attend))))
  // 歷史資格不明者只向管理員顯示；實際授課教師可讀已核准補課的基本名單。
  const makeupEntries = roster.entries.filter(row => row.makeups.length && (viewer.isAdmin || row.makeups.some(isMakeupSource)))
  const history = calendar.status === 'completed' || (viewer.isAdmin && calendar.status === 'cancelled') ? await MakeupAttempt.findAll({where:{CalendarId:calendarId,state:viewer.isAdmin?{[Op.in]:['completed','missed','cancelled']}:{[Op.in]:['completed','missed']}},raw:true,order:[['id','DESC']]}) : []
  const canCorrectHistory = viewer.isAdmin && calendar.status === 'completed' && Number(calendar.Course.isActive) === 1
  const historyLessons = canCorrectHistory && history.length ? await MakeupLesson.findAll({
    where: { id: { [Op.in]: [...new Set(history.map(a => a.MakeupLessonId))] } }, raw: true
  }) : []
  const historyLessonById = new Map(historyLessons.map(l => [l.id, l]))
  const visibleIds = [...new Set([...formalRows, ...makeupEntries].map(row => row.studentId).concat(history.map(a=>a.StudentId)))]
  const students = visibleIds.length ? await Student.findAll({
    attributes: ['id', 'studentNo', 'name'], where: { id: { [Op.in]: visibleIds } },
    order: [['id', 'ASC']], raw: true
  }) : []
  const studentById = new Map(students.map(student => [student.id, student]))
  const rowById = new Map(formalRows.map(row => [row.studentId, row]))
  const makeupList = makeupEntries.filter(row => studentById.has(row.studentId)).map(row => {
    const m=row.makeups[0], attempt=attemptRows.find(a=>a.MakeupLessonId===m.id)
    return {...studentById.get(row.studentId), needsReview:row.makeupReview,
      rosterKey: rosterKey(calendar, row.studentId, row.candidates, makeupRows),
      makeupId:m.id, assignmentVersion:m.version, attemptVersion:attempt?.version??0,
      canMark:!row.makeupReview&&m.state==='scheduled'&&permissions.canCreate,
      reasonRequired:permissions.lateReasonRequired||Boolean(attempt?.attendanceStatus),
      status:row.makeupReview?'資格待核對':attempt?.attendanceStatus?({'present':'出席','excused':'請假','absent':'曠課'})[attempt.attendanceStatus]:m.state==='completed'?'歷史已補課（出席證據待核對）':STATES.scheduled,
      sources:row.makeups.filter(m=>viewer.isAdmin).map(m=>({attendId:m.AttendId}))}
  })

  return {
    calendar,
    standaloneMakeup:isStandaloneMakeup(calendar),
    course: calendar.Course,
    isAdmin: viewer.isAdmin,
    calendarDate,
    pendingCount: formalRows.filter(row => !row.canMarkFormal).length,
    makeupPendingCount: makeupEntries.filter(row => row.makeups.some(m => m.state === 'scheduled')).length,
    makeupReviewCount: viewer.isAdmin ? makeupEntries.filter(row => row.makeupReview).length + roster.orphanCount : makeupEntries.filter(row => row.makeupReview).length,
    makeups: makeupList,
    makeupHistory: history.filter(a => studentById.has(a.StudentId)).map(a => {
      const lesson = historyLessonById.get(a.MakeupLessonId)
      return { name: studentById.get(a.StudentId).name, state: ({completed:'完成',missed:'再次缺課',cancelled:'取消'})[a.state],
        attendance: ({present:'出席',excused:'請假',absent:'曠課'})[a.attendanceStatus] || '尚未點名',
        canCorrect: Boolean(canCorrectHistory && ['completed','missed'].includes(a.state) && lesson && lesson.version === resolutionVersion(a)),
        makeupId: a.MakeupLessonId, attemptId: a.id, assignmentVersion: lesson?.version, attemptVersion: a.version,
        isPresent: a.attendanceStatus === 'present', isExcused: a.attendanceStatus === 'excused', isAbsent: a.attendanceStatus === 'absent', attendanceReason: a.attendanceReason }
    }),
    isAssignedTeacher: calendar.Teacher.UserId === viewer.userId,
    ...attendancePermissions(viewer, calendar, calendar.Course.isActive),
    students: students.filter(student => rowById.has(student.id)).map(student => {
      const row = rowById.get(student.id)
      return { ...student, rosterKey: rosterKey(calendar, student.id, row.candidates, makeupRows), needsEnrollmentReview: !row.canMarkFormal, hasAttend: Boolean(row.attend),
        attendStatus: row.attend?.status ?? null, attendReason: row.attend?.reason ?? '',
        attendId: row.attend?.id ?? null, attendVersion: row.attend?.version ?? null }
    })
  }
}

async function recordAttendance({
  courseId, calendarId, studentId, userId, sessionVersion, calendarStartAt, calendarEndAt, rosterKey: suppliedRosterKey, status, reason = '', correctionReason
}) {
  if (
    ![courseId, calendarId, studentId, userId].every(id => Number.isSafeInteger(id) && id > 0) ||
    typeof calendarStartAt !== 'string' || typeof calendarEndAt !== 'string'
  ) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  const allowedStatuses = [
    ATTEND_STATUS.PRESENT,
    ATTEND_STATUS.ABSENT,
    ATTEND_STATUS.EXCUSED
  ]

  if (!allowedStatuses.includes(status)) {
    return { ok: false, code: 'INVALID_STATUS' }
  }

  if (typeof reason !== 'string') {
    return { ok: false, code: 'INVALID_REASON' }
  }

  const normalizedReason = reason.trim()

  if (normalizedReason.length > 255) {
    return { ok: false, code: 'INVALID_REASON' }
  }

  if (status === ATTEND_STATUS.EXCUSED && normalizedReason === '') {
    return { ok: false, code: 'REASON_REQUIRED' }
  }

  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const locked = { transaction, lock: transaction.LOCK.UPDATE }
    const viewer = await getAttendanceViewer(userId, { transaction, sessionVersion })
    if (!viewer) return { ok: false, code: 'CALENDAR_UNAVAILABLE' }
    const student = await Student.findByPk(studentId, { ...locked, attributes: ['id'] })
    const course = await Course.findByPk(courseId, { ...locked, attributes: ['id', 'isActive'] })
    const calendar = await Calendar.findOne({ ...locked, where: { id: calendarId, CourseId: courseId,
      ...(viewer.isAdmin ? {} : { TeacherId: viewer.teacherId }) } })
    const permissions = attendancePermissions(viewer, calendar, course?.isActive)
    if (!student || isStandaloneMakeup(calendar) || !permissions.canCreate) return { ok: false, code: 'CALENDAR_UNAVAILABLE' }
    const lateReason = permissions.lateReasonRequired ? readReason(correctionReason) : null
    if (permissions.lateReasonRequired && !lateReason) return { ok: false, code: 'CORRECTION_REASON_REQUIRED' }

    if (
      calendar.startAt.toISOString() !== calendarStartAt ||
      calendar.endAt.toISOString() !== calendarEndAt
    ) {
      return { ok: false, code: 'CALENDAR_CHANGED' }
    }

    const existing = await Attend.findOne({
      ...locked,
      where: { CalendarId: calendarId, StudentId: studentId }
    })


    const enrollments = await Enrollment.findAll({
      ...locked,
      attributes: ['id', 'StudentId', ...ENROLLMENT_PERIOD_FIELDS],
      where: {
        StudentId: studentId,
        CourseId: courseId,
        ...getCandidateEnrollmentWhere(calendar.startAt, Op)
      }
    })

    const enrollment = getConfirmedSessionEnrollment(enrollments, calendar.startAt)
    const makeups = await loadSessionMakeups({ MakeupLesson, Attend }, calendarId, Op, transaction)
    if (makeups.some(m => !m.Attend?.StudentId || m.Attend.StudentId === studentId)) return { ok: false, code: 'ROSTER_REQUIRES_REVIEW' }
    if (suppliedRosterKey !== rosterKey(calendar, studentId, enrollments, makeups)) return { ok: false, code: 'ROSTER_CHANGED' }
    if (!enrollment) {
      return { ok: false, code: 'ENROLLMENT_UNCONFIRMED' }
    }

    if (existing) {
      if (existing.EnrollmentId !== enrollment.id) return { ok: false, code: 'ENROLLMENT_UNCONFIRMED' }
      return existing.status === status && existing.reason === normalizedReason && existing.isAttend === (status === ATTEND_STATUS.PRESENT)
        ? { ok: true, created: false } : { ok: false, code: 'ATTEND_ALREADY_EXISTS' }
    }
    const created = await Attend.create({
      CalendarId: calendarId,
      StudentId: studentId,
      EnrollmentId: enrollment.id,
      status,
      isAttend: status === ATTEND_STATUS.PRESENT,
      reason: normalizedReason,
      recordedBy: userId,
      version: 0
    }, { transaction })

    await AuditLog.create({ actorId: userId, entityType: 'Attend', entityId: created.id,
      action: 'create', after: { status, reason: normalizedReason, version: 0, CalendarId: calendarId, TeacherId: calendar.TeacherId },
      reason: lateReason || (viewer.isAdmin ? '管理員代點名' : '實際授課教師點名') }, { transaction })
    return { ok: true, created: true }
  })
}

async function updateAttendance({
  courseId, calendarId, studentId, attendId, attendVersion, userId, sessionVersion,
  calendarStartAt, calendarEndAt, rosterKey: suppliedRosterKey, status, reason = '', correctionReason
}) {
  const allowedStatuses = [
    ATTEND_STATUS.PRESENT,
    ATTEND_STATUS.ABSENT,
    ATTEND_STATUS.EXCUSED
  ]

  if (
    ![courseId, calendarId, studentId, attendId, userId]
      .every(id => Number.isSafeInteger(id) && id > 0) ||
    !isWritableVersion(attendVersion, 2147483647) ||
    typeof calendarStartAt !== 'string' ||
    typeof calendarEndAt !== 'string'
  ) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  if (!allowedStatuses.includes(status)) {
    return { ok: false, code: 'INVALID_STATUS' }
  }

  if (typeof reason !== 'string' || reason.trim().length > 255) {
    return { ok: false, code: 'INVALID_REASON' }
  }

  if (
    !readReason(correctionReason)
  ) {
    return { ok: false, code: 'CORRECTION_REASON_REQUIRED' }
  }

  const normalizedReason = reason.trim()

  if (status === ATTEND_STATUS.EXCUSED && !normalizedReason) {
    return { ok: false, code: 'REASON_REQUIRED' }
  }

  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const locked = { transaction, lock: transaction.LOCK.UPDATE }
    const viewer = await getAttendanceViewer(userId, { transaction, sessionVersion })
    if (!viewer) return { ok: false, code: 'CALENDAR_UNAVAILABLE' }
    const student = await Student.findByPk(studentId, { ...locked, attributes: ['id'] })
    const course = await Course.findByPk(courseId, { ...locked, attributes: ['id', 'isActive'] })
    const calendar = await Calendar.findOne({ ...locked, where: { id: calendarId, CourseId: courseId,
      ...(viewer.isAdmin ? {} : { TeacherId: viewer.teacherId }) } })
    if (!student || isStandaloneMakeup(calendar) || !attendancePermissions(viewer, calendar, course?.isActive).canUpdate) {
      return { ok: false, code: 'CALENDAR_UNAVAILABLE' }
    }

    if (
      calendar.startAt.toISOString() !== calendarStartAt ||
      calendar.endAt.toISOString() !== calendarEndAt
    ) {
      return { ok: false, code: 'CALENDAR_CHANGED' }
    }

    const attend = await Attend.findOne({
      ...locked,
      where: {
        id: attendId,
        CalendarId: calendarId,
        StudentId: studentId
      }
    })

    if (!attend) return { ok: false, code: 'ATTEND_NOT_FOUND' }

    if (
      !allowedStatuses.includes(attend.status) ||
      !isWritableVersion(attend.version, 2147483647)
    ) {
      return { ok: false, code: 'ATTEND_REQUIRES_REVIEW' }
    }

    if (attend.version !== attendVersion) {
      return { ok: false, code: 'VERSION_CONFLICT' }
    }

    const enrollments = await Enrollment.findAll({
      ...locked,
      attributes: ['id', 'StudentId', ...ENROLLMENT_PERIOD_FIELDS],
      where: { StudentId: studentId, CourseId: courseId, ...getCandidateEnrollmentWhere(calendar.startAt, Op) }
    })
    const enrollment = getConfirmedSessionEnrollment(enrollments, calendar.startAt)
    const makeups = await loadSessionMakeups({ MakeupLesson, Attend }, calendarId, Op, transaction)
    if (makeups.some(m => !m.Attend?.StudentId || m.Attend.StudentId === studentId)) return { ok: false, code: 'ROSTER_REQUIRES_REVIEW' }
    if (suppliedRosterKey !== rosterKey(calendar, studentId, enrollments, makeups)) return { ok: false, code: 'ROSTER_CHANGED' }
    if (!enrollment || enrollment.id !== attend.EnrollmentId) {
      return { ok: false, code: 'ENROLLMENT_UNCONFIRMED' }
    }

    const isAttend = status === ATTEND_STATUS.PRESENT

    if (
      attend.status === status &&
      attend.reason === normalizedReason &&
      attend.isAttend === isAttend
    ) {
      return { ok: true, changed: false }
    }

    const compensation = await readCompensation({ MakeupLesson, TuitionLeaveReview, TuitionBillItem }, attend, transaction)
    if (compensation.makeupReserved || compensation.creditReserved) return { ok: false, code: 'COMPENSATION_RESERVED' }

    const before = {
      status: attend.status,
      reason: attend.reason,
      isAttend: attend.isAttend,
      version: attend.version
    }
    const after = {
      status,
      reason: normalizedReason,
      isAttend,
      version: attend.version + 1
    }

    await attend.update(after, { transaction })

    await AuditLog.create({
      actorId: userId,
      entityType: 'Attend',
      entityId: attend.id,
      action: 'update',
      before,
      after,
      reason: correctionReason.trim()
    }, { transaction })

    return { ok: true, changed: true }
  })
}

async function getAttendanceHistory({
  courseId, calendarId, studentId, userId
}) {
  const viewer = await getAttendanceViewer(userId)
  if (!viewer) return null
  const { isAdmin, teacherId } = viewer

  const calendar = await Calendar.findOne({
    attributes: ['id', 'TeacherId', 'startAt', 'endAt', 'status', 'sessionKind'],
    where: {
      id: calendarId,
      CourseId: courseId,
      status: {
        [Op.in]: [
          COURSE_SESSION_STATUS.SCHEDULED,
          COURSE_SESSION_STATUS.COMPLETED,
          COURSE_SESSION_STATUS.CANCELLED
        ]
      }
    },
    include: [
      {
        model: Teacher,
        attributes: [],
        ...(isAdmin ? {} : { where: { id: teacherId } }),
        required: true
      },
      {
        model: Course,
        attributes: ['id', 'courseNo', 'name'],
        required: true
      }
    ],
    raw: true,
    nest: true
  })

  if (!validSession(calendar) || isStandaloneMakeup(calendar) || (!isAdmin && calendar.TeacherId !== teacherId)) return null

  const attend = await Attend.findOne({
    attributes: ['id', 'status'],
    where: {
      CalendarId: calendarId,
      StudentId: studentId
    },
    include: [{
      model: Student,
      attributes: ['id', 'studentNo', 'name'],
      required: true
    }],
    raw: true,
    nest: true
  })

  if (!attend) return null

  const logs = await AuditLog.findAll({
    attributes: ['id', 'actorId', 'action', 'before', 'after', 'reason', 'occurredAt'],
    where: {
      entityType: 'Attend',
      entityId: attend.id,
      action: { [Op.in]: ['create', 'update'] }
    },
    order: [['id', 'DESC']],
    limit: 50,
    raw: true
  })

  const actorIds = [...new Set(logs.map(log => log.actorId))]
  const actors = actorIds.length === 0
    ? []
    : await User.findAll({
        attributes: ['id', 'name', 'userNo'],
        where: { id: { [Op.in]: actorIds } },
        raw: true
      })

  return {
    calendar,
    course: calendar.Course,
    student: attend.Student,
    attend,
    logs,
    actors
  }
}

module.exports = { 
  getAttendanceHome,
  getCourseAttendanceSessions,
  getAttendanceRoster,
  recordAttendance,
  updateAttendance,
  getAttendanceHistory
}
