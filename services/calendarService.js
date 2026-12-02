const { isStandaloneMakeup } = require('../utils/sessionKind')
// 在交易內檢查教師、教室與時段，建立、調整或取消課堂。

const { runWriteTransaction } = require('../utils/writeTransaction')

const { Op, col, fn, literal, where } = require('sequelize')

const { Diary, Classroom, Course, Calendar, Teacher, User, Enrollment, SessionEnrollmentGrant, Attend, MakeupLesson, MakeupAttempt, TuitionLeaveReview, TuitionBill, TuitionBillItem, AuditLog, TeacherLeaveRequest, TeacherWorkPolicy, TeacherShift, sequelize } = require('../models')

const ATTEND_STATUS = require('../constants/attendStatus')
const COURSE_SESSION_BATCH_LIMIT = require('../constants/courseSessionBatchLimit')
const COURSE_SESSION_STATUS = require('../constants/courseSessionStatus')
const TEACHER_STATUS = require('../constants/teacherStatus')
const TUITION_BILL_ITEM_KIND = require('../constants/tuitionBillItemKind')
const TUITION_BILL_STATUS = require('../constants/tuitionBillStatus')

const { loadSessionEnrollments } = require('./sessionEnrollmentGrantRules')
const { validEvidence, attemptData, outcome, getActiveAttempt } = require('./makeupAttemptRules')
const { readCompensation } = require('./absenceCompensationRules')
const { resolveSessionRoster, loadSessionMakeups } = require('./sessionRosterRules')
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
      if (isStandaloneMakeup(current) || !canEditScheduledSession(current) || slots[0].startAt <= new Date() || current.version !== editing.version ||
          await Attend.count({ where: { CalendarId: current.id }, transaction }) ||
          await Diary.count({ where: { CalendarId: current.id }, transaction }) ||
          await findIssuedSessionBill(courseId, current.id, transaction)) return { ok: false, code: 'SESSION_CHANGED' }
      if ((await loadSessionMakeups({MakeupLesson,Attend},current.id,Op,transaction)).length) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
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
      if (isStandaloneMakeup(current) || !canEditScheduledSession(current) || slots[0].startAt <= new Date()) return { ok: false, code: 'SESSION_CHANGED' }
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

    if (await Diary.count({ where: { CalendarId: calendar.id }, transaction })) return { ok:false, code:'CALENDAR_HAS_DIARY' }

    // 正式出帳也會鎖定課程。取得鎖之後，再查是否有帳單包含這個課堂 ID。
    const billedItem = await findIssuedSessionBill(courseId, calendarId, transaction)
    if (billedItem) {
      return { ok: false, code: 'CALENDAR_ALREADY_BILLED', billId: billedItem.TuitionBillId }
    }

    // 取消原課堂不得使已核准的補償失去原始資格。
    const sourceAttends=await Attend.findAll({transaction,lock:transaction.LOCK.UPDATE,where:{CalendarId:calendar.id,status:{[Op.in]:['excused','absent']}},raw:true})
    for(const source of sourceAttends) {
      const compensation=await readCompensation({MakeupLesson,TuitionLeaveReview,TuitionBillItem},source,transaction)
      if(compensation.makeupReserved||compensation.creditReserved) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
    }
    const linked=await loadSessionMakeups({MakeupLesson,Attend},calendar.id,Op,transaction)
    const cancelling=[]
    for (const row of linked) {
      const lesson=await MakeupLesson.findByPk(row.id,{transaction,lock:transaction.LOCK.UPDATE})
      const source=lesson&&await Attend.findByPk(lesson.AttendId,{transaction,lock:transaction.LOCK.UPDATE})
      if (!lesson||!source||lesson.state!=='scheduled'||lesson.TargetCalendarId!==calendar.id||!Number.isSafeInteger(lesson.version)||lesson.version<0||lesson.version>=2147483647) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
      const attempt=await getActiveAttempt(MakeupAttempt,lesson,transaction)
      if (attempt&&!validEvidence(lesson,attempt,source,calendar)) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
      if (!attempt&&!validEvidence(lesson,attemptData(lesson,source,calendar,'legacy_current'),source,calendar)) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
      cancelling.push({lesson,source,attempt})
    }
    for (const item of cancelling) {
      const {lesson,source}=item
      const attempt=item.attempt||await MakeupAttempt.create(attemptData(lesson,source,calendar,'legacy_current'),{transaction})
      await attempt.update({state:'cancelled',activeMarker:null,version:attempt.version+1},{transaction})
      const before={state:lesson.state,TargetCalendarId:lesson.TargetCalendarId,version:lesson.version}
      const after={state:'pending',TargetCalendarId:null,version:lesson.version+1,updatedBy:actorId}
      await lesson.update(after,{transaction})
      await AuditLog.create({actorId,entityType:'MakeupLesson',entityId:lesson.id,action:'target_cancelled',before,after:{...after,attemptId:attempt.id},reason:'目的課堂取消，回原缺課待安排'},{transaction})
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

    for (const {lesson,attempt,result} of attendanceCheck.makeupOutcomes) {
      await attempt.update({state:result.attemptState,activeMarker:result.activeMarker,version:attempt.version+1},{transaction})
      const before={state:lesson.state,TargetCalendarId:lesson.TargetCalendarId,version:lesson.version}
      const after={state:result.lessonState,TargetCalendarId:result.lessonState==='completed'?calendar.id:null,version:lesson.version+1,updatedBy:actorId}
      await lesson.update(after,{transaction})
      await AuditLog.create({actorId,entityType:'MakeupLesson',entityId:lesson.id,action:'target_completed',before,after:{...after,attemptId:attempt.id,attendanceStatus:attempt.attendanceStatus},reason:'依實際補課出席及目的課堂完成判定'},{transaction})
    }
    await calendar.update(
      { status: COURSE_SESSION_STATUS.COMPLETED },
      { transaction }
    )

    await AuditLog.create({actorId,entityType:'Calendar',entityId:calendar.id,action:'session_completed',before:{status:'scheduled'},after:{status:'completed',makeupCount:attendanceCheck.makeupOutcomes.length},reason:'管理員完成課堂'},{transaction})
    return { ok: true, changed: true }
  })
}

async function checkCourseSessionAttendance({ calendar, transaction }) {
  const locked = {
    transaction,
    lock: transaction.LOCK.UPDATE,
    raw: true
  }

  const enrollments = await loadSessionEnrollments({ Enrollment, SessionEnrollmentGrant }, Op, calendar, locked)

  const attends = await Attend.findAll({
    ...locked,
    attributes: ['StudentId', 'EnrollmentId', 'status'],
    where: { CalendarId: calendar.id }
  })
  const makeups = await loadSessionMakeups({ MakeupLesson, Attend }, calendar.id, Op, transaction)
  if (isStandaloneMakeup(calendar) && (!makeups.length || attends.length)) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
  const roster = resolveSessionRoster({ enrollments, attends, makeups, startAt: calendar.startAt })
  if (makeups.some(m=>m.state!=='scheduled'||!Number.isSafeInteger(m.id)) || roster.entries.some(row=>row.makeupReview)) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
  if (roster.orphanCount || roster.entries.some(row => row.candidates.length && !row.formalEnrollment)) return { ok: false, code: 'ENROLLMENT_UNCONFIRMED' }
  if (roster.entries.some(row => row.formalReview)) return { ok: false, code: 'ATTEND_REQUIRES_REVIEW' }

  const allowedStatuses = [
    ATTEND_STATUS.PRESENT,
    ATTEND_STATUS.ABSENT,
    ATTEND_STATUS.EXCUSED
  ]

  let unmarkedCount = 0

  for (const { attend, formalCandidate } of roster.entries) {
    if (!formalCandidate) continue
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

  const makeupOutcomes=[]
  for (const row of makeups) {
    const lesson=await MakeupLesson.findByPk(row.id,{transaction,lock:transaction.LOCK.UPDATE})
    const source=lesson&&await Attend.findByPk(lesson.AttendId,{transaction,lock:transaction.LOCK.UPDATE})
    if (!lesson||!source) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
    const attempt=await getActiveAttempt(MakeupAttempt,lesson,transaction)
    if (!validEvidence(lesson,attempt,source,calendar)) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
    const result=outcome(attempt)
    if (!result) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
    const original=await Calendar.findByPk(source.CalendarId,locked)
    const originalCourse=original&&await Course.findByPk(original.CourseId,locked)
    if (!original||isStandaloneMakeup(original)||!['scheduled','completed'].includes(original.status)||!(original.endAt instanceof Date)||original.endAt>calendar.startAt||Number(originalCourse?.isActive)!==1) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
    const originalEnrollments=await loadSessionEnrollments({ Enrollment, SessionEnrollmentGrant }, Op, original, { studentId:source.StudentId, ...locked })
    if (!resolveSessionRoster({enrollments:originalEnrollments,attends:[source],startAt:original.startAt}).entries[0]?.canMarkFormal) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
    if ((await readCompensation({MakeupLesson,TuitionLeaveReview,TuitionBillItem},source,transaction,{makeup:lesson})).creditReserved) return {ok:false,code:'MAKEUP_ATTENDANCE_REQUIRES_REVIEW'}
    makeupOutcomes.push({lesson,attempt,result})
  }
  return { ok: true, makeupOutcomes }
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
    attributes: ['startAt', 'endAt', 'status', 'content', 'sessionKind'],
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
