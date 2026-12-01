// 在交易內檢查教師、教室與時段，建立、調整或取消課堂。

const { runWriteTransaction } = require('../utils/writeTransaction')

const { Op, col, fn, literal, where } = require('sequelize')

const { Classroom, Course, Calendar, Teacher, User, Enrollment, Attend, TuitionBill, TuitionBillItem, AuditLog, TeacherLeaveRequest, TeacherWorkPolicy, TeacherShift, sequelize } = require('../models')

const ATTEND_STATUS = require('../constants/attendStatus')
const COURSE_SESSION_BATCH_LIMIT = require('../constants/courseSessionBatchLimit')
const COURSE_SESSION_STATUS = require('../constants/courseSessionStatus')
const TEACHER_STATUS = require('../constants/teacherStatus')
const TUITION_BILL_ITEM_KIND = require('../constants/tuitionBillItemKind')
const TUITION_BILL_STATUS = require('../constants/tuitionBillStatus')

const { getCandidateEnrollmentWhere, isConfirmedSessionEnrollment, candidateEnrollments, ENROLLMENT_PERIOD_FIELDS } = require('./courseSessionEnrollmentRules')
const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { loadScheduleWarnings, WARNING_LABELS } = require('../utils/workforceSchedule')
const { overlapWhere, blockedDates } = require('../utils/scheduleInterval')
const { confirmationKey, confirmationAccepted, validEdit } = require('../utils/scheduleConflictConfirmation')
const { findStudentConflicts } = require('./scheduleConflictService')
const { getTeacherAccountInclude } = require('./teacherService')
const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const { canEditScheduledSession, canCompleteScheduledSession } = require('../policies/sessionAccess')

const { isAllowedSessionDuration } = require('../utils/sessionDuration')
const { parseTaipeiDateTime, getTaipeiDate } = require('../utils/date')

async function getAdminCourseCalendarPage({ courseId, page, pageSize }) {
  const course = await Course.findByPk(courseId, {
    attributes: ['id', 'courseNo', 'name', 'isActive']
  })

  if (!course) {
    return { ok: false, code: 'COURSE_NOT_FOUND' }
  }

  if (course.isActive === false) {
    return { ok: false, code: 'COURSE_CLOSED' }
  }

  const result = await Calendar.findAndCountAll({
    where: { CourseId: courseId },
    order: [['id', 'ASC']],
    limit: pageSize,
    offset: (page - 1) * pageSize,
    raw: true
  })

  return {
    ok: true,
    course: course.toJSON(),
    rows: result.rows.map(calendar => ({
      ...calendar,
      isLegacy:
        calendar.status === null &&
        calendar.startAt === null &&
        calendar.endAt === null &&
        calendar.TeacherId === null
    })),
    count: result.count
  }
}

async function getCreateCourseSessionFormData(courseId) {
  const course = await Course.findByPk(courseId, {
    attributes: ['id', 'courseNo', 'name', 'TeacherId', 'isActive', 'time']
  })

  if (!course) {
    return { ok: false, code: 'COURSE_NOT_FOUND' }
  }

  if (course.isActive !== true) {
    return { ok: false, code: 'COURSE_CLOSED' }
  }

  const teachers = await Teacher.findAll({
    attributes: ['id', 'name'],
    include: [getTeacherAccountInclude()],
    where: { status: TEACHER_STATUS.ACTIVE },
    order: [['id', 'ASC']],
    raw: true,
    nest: true
  })

  return {
    ok: true,
    course: course.toJSON(),
    rooms: await Classroom.findAll({ where: { isActive: true }, order: [['name', 'ASC']], raw: true }),
    teachers
  }
}

async function createCourseSession(courseId, sessionData = {}) {
  if (!Number.isSafeInteger(courseId) || courseId < 1) {
    return { ok: false, code: 'INVALID_COURSE_ID' }
  }

  const prepared = prepareCourseSessionData(sessionData)
  if (!prepared.ok) return prepared

  const slot = { ...prepared.data, date: getTaipeiDate(prepared.data.startAt) }
  return saveCourseSessions(courseId, [slot], { batch: false, conflictKey: sessionData.conflictKey, conflictReason: sessionData.conflictReason, actorId: sessionData.actorId, actorSessionVersion: sessionData.actorSessionVersion, editing: sessionData.editing })
}

async function createCourseSessionBatch(courseId, { dates, startTime, endTime, teacherId, content, classroomId, conflictKey, conflictReason, actorId, actorSessionVersion } = {}) {
  if (!Number.isSafeInteger(courseId) || courseId < 1) {
    return { ok: false, code: 'INVALID_COURSE_ID' }
  }

  if (
    !Array.isArray(dates) || dates.length === 0 || dates.length > COURSE_SESSION_BATCH_LIMIT ||
    dates.some(date => typeof date !== 'string' || !parseTaipeiDateTime(`${date}T00:00`))
  ) {
    return { ok: false, code: 'INVALID_DATES' }
  }

  if (new Set(dates).size !== dates.length) {
    return { ok: false, code: 'DUPLICATE_DATES' }
  }

  const slots = []
  for (const date of [...dates].sort()) {
    const prepared = prepareCourseSessionData({
      startAt: typeof startTime === 'string' ? `${date}T${startTime}` : null,
      endAt: typeof endTime === 'string' ? `${date}T${endTime}` : null,
      teacherId, classroomId,
      content
    })
    if (!prepared.ok) return prepared
    slots.push({ ...prepared.data, date })
  }

  return saveCourseSessions(courseId, slots, { batch: true, conflictKey, conflictReason, actorId, actorSessionVersion })
}

async function currentAdmin(actorId, actorSessionVersion, transaction) {
  if (!Number.isSafeInteger(actorId) || actorId < 1 || !Number.isSafeInteger(actorSessionVersion) || actorSessionVersion < 1) return false
  const actor = await User.findByPk(actorId, { transaction, lock: transaction.LOCK.UPDATE,
    attributes: ['id', 'isActive', 'isAdmin', 'sessionVersion'], raw: true })
  return isEffectiveAdmin(actor) && actor.sessionVersion === actorSessionVersion
}

async function saveCourseSessions(courseId, slots, { batch, conflictKey, conflictReason, actorId, actorSessionVersion, editing }) {
  if (!validEdit(editing)) return { ok: false, code: 'SESSION_CHANGED' }
  const driverTimezone = sequelize.options.dialectOptions?.timezone

  if (
    sequelize.options.timezone !== '+00:00' ||
    (driverTimezone !== undefined && driverTimezone !== '+00:00')
  ) {
    return { ok: false, code: 'UTC_TIMEZONE_REQUIRED' }
  }

  const { teacherId, classroomId } = slots[0]

  return runWriteTransaction(sequelize, {}, async transaction => {
    // 先取得校務課表寫入鎖，再建立交易的讀取快照，以便檢查同時新增的其他班級。
    await lockScheduleWrites(sequelize, transaction)
    const locked = { transaction, lock: transaction.LOCK.UPDATE }
    // AccountWrites 也先鎖 User 再鎖 Teacher；在排課鎖內核對目前管理員與 Session Version。
    if (!await currentAdmin(actorId, actorSessionVersion, transaction)) return { ok: false, code: 'FORBIDDEN' }
    const course = await Course.findByPk(courseId, {
      attributes: ['id', 'isActive', 'TeacherId'],
      ...locked
    })
    if (!course) return { ok: false, code: 'COURSE_NOT_FOUND' }
    if (course.isActive !== true) return { ok: false, code: 'COURSE_CLOSED' }

    const teacher = await Teacher.findByPk(teacherId, {
      attributes: ['id', 'status'],
      ...locked
    })
    if (!teacher || teacher.status !== TEACHER_STATUS.ACTIVE) {
      return { ok: false, code: 'TEACHER_UNAVAILABLE' }
    }

    const room = classroomId ? await Classroom.findByPk(classroomId, locked) : null
    if (classroomId && (!room || room.isActive !== true)) return { ok: false, code: 'INVALID_ROOM' }
    let current, beforeAssignment
    if (editing) {
      current = await Calendar.findOne({ where: { id: editing.id, CourseId: courseId }, ...locked })
      if (!canEditScheduledSession(current) || slots[0].startAt <= new Date() || current.version !== editing.version ||
          await Attend.count({ where: { CalendarId: current.id }, transaction }) ||
          await findIssuedSessionBill(courseId, current.id, transaction)) return { ok: false, code: 'SESSION_CHANGED' }
      beforeAssignment = { TeacherId: current.TeacherId, startAt: current.startAt, endAt: current.endAt, version: current.version }
    }
    const conflicts = await Calendar.findAll({
      attributes: ['startAt', 'endAt'],
      where: {
        status: { [Op.in]: [COURSE_SESSION_STATUS.SCHEDULED, COURSE_SESSION_STATUS.COMPLETED] },
        [Op.and]: [
          { [Op.or]: [{ CourseId: courseId }, { TeacherId: teacherId }, ...(classroomId ? [{ ClassroomId: classroomId }] : [])] },
          ...(editing ? [{ id: { [Op.ne]: editing.id } }] : []),
          {
            [Op.or]: slots.map(slot => overlapWhere(Op, slot))
          }
        ]
      },
      raw: true,
      transaction
    })

    if (conflicts.length > 0) {
      const dates = blockedDates(slots, conflicts)
      return {
        ok: false,
        code: 'TIME_CONFLICT',
        ...(batch ? { conflictDates: dates.length ? dates : slots.map(slot => slot.date) } : {})
      }
    }

    const workforce = await loadScheduleWarnings({ TeacherLeaveRequest, TeacherWorkPolicy, TeacherShift, Op }, teacherId, slots, transaction)
    if (workforce.blocked.length) return { ok:false, code:'TEACHER_LEAVE_CONFLICT', conflictDates:workforce.blocked }
    const warnings = await findStudentConflicts(courseId, slots, transaction, editing?.id)
    if (warnings || workforce.warnings.length) {
      const key = confirmationKey({ courseId, teacherId, classroomId, slots, editing, conflicts: warnings?.evidence ?? [], workforce: workforce.warnings })
      if (!confirmationAccepted(key, conflictKey, conflictReason, actorId)) return { ok:false, code:workforce.warnings.length?'SCHEDULE_WARNING':'STUDENT_CONFLICT', key, conflicts:warnings?.conflicts??[], workforceWarnings:workforce.warnings.map(w=>({date:w.date,label:WARNING_LABELS[w.code]})) }
    }

    const rows = slots.map(({ startAt, endAt, content }) => ({
      CourseId: courseId,
      TeacherId: teacherId, ClassroomId: classroomId,
      startAt,
      endAt,
      status: COURSE_SESSION_STATUS.SCHEDULED,
      content,
      date: null,
      period: null,
      isActive: false
    }))

    let id
    if (current) {
      if (!canEditScheduledSession(current) || slots[0].startAt <= new Date()) return { ok: false, code: 'SESSION_CHANGED' }
      await current.update({ ...rows[0], version: current.version + 1 }, { transaction })
      id = current.id
    } else if (batch) {
      await Calendar.bulkCreate(rows, { transaction, validate: true })
    } else {
      const calendar = await Calendar.create(rows[0], { transaction })
      id = calendar.id
    }

    if (current && beforeAssignment.TeacherId !== teacherId) {
      await AuditLog.create({ actorId, entityType: 'Calendar', entityId: id, action: 'teacher_reassigned',
        before: beforeAssignment, after: { TeacherId: teacherId, startAt: rows[0].startAt, endAt: rows[0].endAt, version: current.version },
        reason: '調整實際授課教師' }, { transaction })
    } else if (!current && course.TeacherId !== teacherId) {
      await AuditLog.create({ actorId, entityType: batch ? 'Course' : 'Calendar', entityId: batch ? courseId : id, action: 'substitute_assigned',
        after: { courseId, ownerTeacherId: course.TeacherId, TeacherId: teacherId, slots: slots.map(s => ({ startAt: s.startAt, endAt: s.endAt })) },
        reason: '安排代課教師' }, { transaction })
    }
    if (warnings) await AuditLog.create({ actorId, entityType: 'Course', entityId: courseId, action: 'student_conflict_override', reason: conflictReason.trim(),
      after: { teacherId, classroomId, sessionId: id ?? null, slots: slots.map(s => ({ startAt: s.startAt, endAt: s.endAt })), conflicts: warnings.evidence } }, { transaction })
    if (workforce.warnings.length) await AuditLog.create({actorId,entityType:'Course',entityId:courseId,action:'workforce_conflict_override',reason:conflictReason.trim(),after:{teacherId,sessionId:id??null,warnings:workforce.warnings,slots:slots.map(s=>({startAt:s.startAt,endAt:s.endAt}))}},{transaction})
    if (room && !room.hasBeenUsed) await room.update({ hasBeenUsed: true }, { transaction })
    const totalCount = await Calendar.count({ where: { CourseId: courseId }, transaction })
    return { ok: true, data: batch ? { createdCount: rows.length, totalCount } : { id, totalCount } }
  })
}

function findIssuedSessionBill(courseId, calendarId, transaction) {
  return TuitionBillItem.findOne({
      attributes: ['TuitionBillId'],
      where: {
        CourseId: courseId,
        kind: TUITION_BILL_ITEM_KIND.COURSE_FEE,
        [Op.and]: where(fn(
          'JSON_CONTAINS',
          col('TuitionBillItem.sourceSnapshot'),
          JSON.stringify({ calendarId }),
          literal("'$.calendars'")
        ), 1)
      },
      include: [{ model: TuitionBill, attributes: [], where: { status: TUITION_BILL_STATUS.ISSUED }, required: true }],
      raw: true,
      transaction
    })
}

async function cancelCourseSession(courseId, calendarId, { actorId, actorSessionVersion } = {}) {
  if (!Number.isSafeInteger(courseId) || courseId < 1) {
    return { ok: false, code: 'INVALID_COURSE_ID' }
  }

  if (!Number.isSafeInteger(calendarId) || calendarId < 1) {
    return { ok: false, code: 'INVALID_CALENDAR_ID' }
  }

  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    if (!await currentAdmin(actorId, actorSessionVersion, transaction)) return { ok: false, code: 'FORBIDDEN' }
    const course = await Course.findByPk(courseId, {
      attributes: ['id', 'isActive'],
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!course) {
      return { ok: false, code: 'COURSE_NOT_FOUND' }
    }

    if (course.isActive !== true) {
      return { ok: false, code: 'COURSE_CLOSED' }
    }

    const calendar = await Calendar.findOne({
      where: { id: calendarId, CourseId: courseId },
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!calendar) {
      return { ok: false, code: 'CALENDAR_NOT_FOUND' }
    }

    if (calendar.status === COURSE_SESSION_STATUS.CANCELLED) {
      return { ok: true, changed: false }
    }

    if (calendar.status !== COURSE_SESSION_STATUS.SCHEDULED) {
      return { ok: false, code: 'CALENDAR_NOT_CANCELLABLE' }
    }

    // 正式出帳也會鎖定課程。取得鎖之後，再查是否有帳單包含這個課堂 ID。
    const billedItem = await findIssuedSessionBill(courseId, calendarId, transaction)
    if (billedItem) {
      return { ok: false, code: 'CALENDAR_ALREADY_BILLED', billId: billedItem.TuitionBillId }
    }

    await calendar.update({ status: COURSE_SESSION_STATUS.CANCELLED }, { transaction })
    await AuditLog.create({ actorId, entityType: 'Calendar', entityId: calendar.id, action: 'session_cancelled',
      before: { status: COURSE_SESSION_STATUS.SCHEDULED, TeacherId: calendar.TeacherId },
      after: { status: COURSE_SESSION_STATUS.CANCELLED, TeacherId: calendar.TeacherId }, reason: '管理員取消課堂' }, { transaction })

    return { ok: true, changed: true }
  })
}

async function completeCourseSession(courseId, calendarId, { actorId, actorSessionVersion } = {}) {
  if (!Number.isSafeInteger(courseId) || courseId < 1) {
    return { ok: false, code: 'INVALID_COURSE_ID' }
  }

  if (!Number.isSafeInteger(calendarId) || calendarId < 1) {
    return { ok: false, code: 'INVALID_CALENDAR_ID' }
  }

  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    if (!await currentAdmin(actorId, actorSessionVersion, transaction)) return { ok: false, code: 'FORBIDDEN' }
    const locked = {
      transaction,
      lock: transaction.LOCK.UPDATE
    }

    const course = await Course.findByPk(courseId, {
      ...locked,
      attributes: ['id', 'isActive']
    })

    if (!course) {
      return { ok: false, code: 'COURSE_NOT_FOUND' }
    }

    if (course.isActive !== true) {
      return { ok: false, code: 'COURSE_CLOSED' }
    }

    const calendar = await Calendar.findOne({
      ...locked,
      where: {
        id: calendarId,
        CourseId: courseId
      }
    })

    if (!calendar) {
      return { ok: false, code: 'CALENDAR_NOT_FOUND' }
    }

    if (calendar.status === COURSE_SESSION_STATUS.COMPLETED) {
      return { ok: true, changed: false }
    }

    if (calendar.status !== COURSE_SESSION_STATUS.SCHEDULED) {
      return { ok: false, code: 'CALENDAR_NOT_COMPLETABLE' }
    }

    if (
      !Number.isSafeInteger(calendar.TeacherId) ||
      calendar.TeacherId < 1 ||
      !(calendar.startAt instanceof Date) ||
      !Number.isFinite(calendar.startAt.getTime()) ||
      !(calendar.endAt instanceof Date) ||
      !Number.isFinite(calendar.endAt.getTime()) ||
      calendar.startAt >= calendar.endAt
    ) {
      return { ok: false, code: 'CALENDAR_REQUIRES_REVIEW' }
    }

    if (!canCompleteScheduledSession(calendar)) {
      return { ok: false, code: 'CALENDAR_NOT_ENDED' }
    }

    if (await TeacherLeaveRequest.findOne({ ...locked, where:{TeacherId:calendar.TeacherId,status:'approved',...overlapWhere(Op,calendar)} })) return {ok:false,code:'TEACHER_LEAVE_CONFLICT'}
    const attendanceCheck = await checkCourseSessionAttendance({
      calendar,
      transaction
    })

    if (!attendanceCheck.ok) {
      return attendanceCheck
    }

    await calendar.update(
      { status: COURSE_SESSION_STATUS.COMPLETED },
      { transaction }
    )

    return { ok: true, changed: true }
  })
}

async function checkCourseSessionAttendance({ calendar, transaction }) {
  const locked = {
    transaction,
    lock: transaction.LOCK.UPDATE,
    raw: true
  }

  const enrollments = await Enrollment.findAll({
    ...locked,
    attributes: ['id', 'StudentId', ...ENROLLMENT_PERIOD_FIELDS],
    where: {
      CourseId: calendar.CourseId,
      ...getCandidateEnrollmentWhere(calendar.startAt, Op)
    }
  })

  const enrollmentByStudentId = new Map()

  for (const enrollment of candidateEnrollments(enrollments, calendar.startAt)) {
    if (
      !Number.isSafeInteger(enrollment.StudentId) ||
      enrollment.StudentId < 1 ||
      !isConfirmedSessionEnrollment(enrollment, calendar.startAt) ||
      enrollmentByStudentId.has(enrollment.StudentId)
    ) {
      return {
        ok: false,
        code: 'ENROLLMENT_UNCONFIRMED'
      }
    }

    enrollmentByStudentId.set(enrollment.StudentId, enrollment)
  }

  const attends = await Attend.findAll({
    ...locked,
    attributes: ['StudentId', 'EnrollmentId', 'status'],
    where: {
      CalendarId: calendar.id
    }
  })

  const attendByStudentId = new Map()

  for (const attend of attends) {
    const enrollment = enrollmentByStudentId.get(attend.StudentId)

    if (
      !enrollment ||
      attend.EnrollmentId !== enrollment.id ||
      attendByStudentId.has(attend.StudentId)
    ) {
      return {
        ok: false,
        code: 'ATTEND_REQUIRES_REVIEW'
      }
    }

    attendByStudentId.set(attend.StudentId, attend)
  }

  const allowedStatuses = [
    ATTEND_STATUS.PRESENT,
    ATTEND_STATUS.ABSENT,
    ATTEND_STATUS.EXCUSED
  ]

  let unmarkedCount = 0

  for (const studentId of enrollmentByStudentId.keys()) {
    const attend = attendByStudentId.get(studentId)

    if (!attend || attend.status === ATTEND_STATUS.UNMARKED) {
      unmarkedCount += 1
    } else if (!allowedStatuses.includes(attend.status)) {
      return {
        ok: false,
        code: 'ATTEND_REQUIRES_REVIEW'
      }
    }
  }

  if (unmarkedCount > 0) {
    return {
      ok: false,
      code: 'ATTEND_INCOMPLETE',
      unmarkedCount
    }
  }

  return { ok: true }
}

async function getCourseCalendarData(courseId, scope) {
  if (!scope || (!scope.admin && !scope.teacherId)) return null
  const all = scope.admin || scope.ownedCourseIds.includes(courseId)
  const course = await Course.findOne({
    attributes: ['id', 'courseNo', 'name'],
    where: { id: courseId },
    raw: true
  })

  if (!course) return null

  const sessions = await Calendar.findAll({
    attributes: ['startAt', 'endAt', 'status', 'content'],
    where: {
      CourseId: courseId,
      ...(all ? {} : { TeacherId: scope.teacherId }),
      status: { [Op.in]: Object.values(COURSE_SESSION_STATUS) },
      startAt: { [Op.ne]: null },
      endAt: { [Op.ne]: null }
    },
    order: [['startAt', 'ASC'], ['id', 'ASC']],
    raw: true
  })

  return all || sessions.length ? { course, sessions } : null
}

async function getLegacyCalendarEditData(courseId, calendarId) {
  const calendar = await Calendar.findOne({
    where: {
      id: calendarId,
      CourseId: courseId,
      status: null,
      startAt: null,
      endAt: null,
      TeacherId: null,
      isActive: true
    },
    include: [{
      model: Course,
      attributes: ['id', 'courseNo', 'name'],
      where: { isActive: true },
      required: true
    }]
  })

  return calendar ? calendar.toJSON() : null
}

async function updateLegacyCalendar(courseId, calendarId, { date, content }) {
  if (!Number.isSafeInteger(courseId) || courseId < 1) {
    return { ok: false, code: 'INVALID_COURSE_ID' }
  }

  if (!Number.isSafeInteger(calendarId) || calendarId < 1) {
    return { ok: false, code: 'INVALID_CALENDAR_ID' }
  }

  if (
    typeof date !== 'string' ||
    !parseTaipeiDateTime(`${date}T00:00`)
  ) {
    return { ok: false, code: 'INVALID_LEGACY_DATE' }
  }

  if (
    typeof content !== 'string' ||
    !content.trim() ||
    content.trim().length > 40
  ) {
    return { ok: false, code: 'INVALID_CONTENT' }
  }

  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const course = await Course.findByPk(courseId, {
      attributes: ['id', 'isActive'],
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!course) {
      return { ok: false, code: 'COURSE_NOT_FOUND' }
    }

    if (course.isActive !== true) {
      return { ok: false, code: 'COURSE_CLOSED' }
    }

    const calendar = await Calendar.findOne({
      where: {
        id: calendarId,
        CourseId: courseId,
        status: null,
        startAt: null,
        endAt: null,
        TeacherId: null,
        isActive: true
      },
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!calendar) {
      return { ok: false, code: 'LEGACY_CALENDAR_UNAVAILABLE' }
    }

    await calendar.update({
      date,
      content: content.trim()
    }, { transaction })

    return { ok: true }
  })
}

function prepareCourseSessionData({ startAt, endAt, teacherId, classroomId = null, content = '' }) {
  if (classroomId !== null && (!Number.isSafeInteger(classroomId) || classroomId < 1)) return { ok: false, code: 'INVALID_ROOM' }
  const parsedStartAt = parseTaipeiDateTime(startAt)
  const parsedEndAt = parseTaipeiDateTime(endAt)

  if (!parsedStartAt) {
    return { ok: false, code: 'INVALID_START_AT' }
  }

  if (!parsedEndAt) {
    return { ok: false, code: 'INVALID_END_AT' }
  }

  if (parsedEndAt.getTime() <= parsedStartAt.getTime()) {
    return { ok: false, code: 'INVALID_TIME_RANGE' }
  }

  if (!isAllowedSessionDuration(parsedStartAt, parsedEndAt)) return { ok: false, code: 'INVALID_DURATION' }

  if (!Number.isSafeInteger(teacherId) || teacherId < 1) {
    return { ok: false, code: 'INVALID_TEACHER_ID' }
  }

  if (typeof content !== 'string' || content.trim().length > 40) {
    return { ok: false, code: 'INVALID_CONTENT' }
  }

  return {
    ok: true,
    data: {
      startAt: parsedStartAt,
      endAt: parsedEndAt,
      teacherId, classroomId,
      content: content.trim()
    }
  }
}

module.exports = {
  createCourseSession,
  createCourseSessionBatch,
  cancelCourseSession,
  completeCourseSession,
  getAdminCourseCalendarPage,
  getCreateCourseSessionFormData,
  getCourseCalendarData,
  getLegacyCalendarEditData,
  updateLegacyCalendar
}
