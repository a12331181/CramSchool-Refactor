const { isStandaloneMakeup } = require('../utils/sessionKind')
const { prepareStandalone } = require('./standaloneMakeupRules')
// 在交易內登記補課決定與目的課堂，連結原請假及折抵紀錄。

const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { overlapWhere } = require('../utils/scheduleInterval')
const { Op, literal } = require('sequelize')
const { categories, categorySql } = require('./makeupReadRules')

const {
  sequelize,
  Attend,
  Calendar,
  Course,
  Teacher, Classroom, TeacherLeaveRequest, TeacherWorkPolicy, TeacherShift,
  Student,
  MakeupLesson, MakeupAttempt,
  TuitionBillItem,
  TuitionLeaveReview, User, AuditLog, Enrollment, SessionEnrollmentGrant
} = require('../models')

const { isEffectiveAdmin, isEnabled, readReason } = require('../utils/accountLifecycle')
const { validSession, attendancePermissions } = require('../policies/sessionAccess')
const { compensationState, readCompensation } = require('./absenceCompensationRules')
const { rosterKey } = require('./rosterVersion')
const { digestOrderedRequest } = require('../utils/writeRequest')
const { confirmationAccepted } = require('../utils/scheduleConflictConfirmation')
const { resolveSessionRoster, loadSessionMakeups } = require('./sessionRosterRules')
const { loadSessionEnrollments } = require('./sessionEnrollmentGrantRules')
const { validEvidence, attemptData, getActiveAttempt, validVersion, statuses, validResolvedEvidence, outcome } = require('./makeupAttemptRules')
const { isMakeupSource } = require('./makeupEligibility')

const { formatTaipeiDateTime, parseTaipeiDateTime } = require('../utils/date')

const sessionIncludes = () => [
  { model: Course, attributes: ['id', 'name'] },
  { model: Teacher, attributes: ['name'] }
]
function sessionLabel(session) {
  return [
    isStandaloneMakeup(session) ? `獨立免費補課（${session.Course?.name || "原課程"}）` : session.Course?.name,
    formatTaipeiDateTime(session.startAt) || '時間待補',
    session.Teacher?.name,
    isStandaloneMakeup(session) ? `#${session.id} ${session.content || ""}` : "",
    session.status === 'cancelled' ? '已取消' : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

async function list({ offset, limit, attendId, date, studentId, courseId, originalDate, status, resolution, readOnlySummary = false }) {
  const scope = { ...(attendId && { id: attendId }), ...(studentId && { StudentId: studentId }), ...(status && { status }) }
  const originalScope = { ...(courseId && { CourseId: courseId }), ...(originalDate && { startAt: { [Op.gte]: parseTaipeiDateTime(originalDate + 'T00:00'), [Op.lt]: new Date(parseTaipeiDateTime(originalDate + 'T00:00').getTime() + 86400000) } }) }
  if (resolution) {
    if (!Object.hasOwn(categories,resolution)) throw new Error('Invalid compensation category')
    scope[Op.and]=[literal(`(${categorySql})='${resolution}'`)]
  }
  const { count, rows } = await Attend.findAndCountAll({
    where: { ...scope, [Op.or]: [{ status: { [Op.in]: ['excused','absent'] } }, { '$MakeupLesson.id$': { [Op.ne]: null } }] },
    attributes: { include: [[literal(categorySql), 'compensationCategory']] },
    include: [
      Student,
      { model: Calendar, where: originalScope, required: true, include: sessionIncludes() },
      { model: MakeupLesson, include: [{ model: Calendar, as: 'target', include: sessionIncludes() }] }
    ],
    subQuery: false,
    order: [['id', 'DESC']],
    limit,
    offset
  })
  const ids = rows.map(row => row.id)
  const [items, reviews, targets, attempts] = await Promise.all([
    ids.length ? TuitionBillItem.findAll({ where: { ActiveLeaveAttendId: ids }, raw: true }) : [],
    ids.length
      ? TuitionLeaveReview.findAll({ where: { AttendId: ids }, order: [['id', 'DESC']], raw: true })
      : [],
    readOnlySummary ? [] : Calendar.findAll({
      where: {
        status: 'scheduled',
        startAt: {
          [Op.gte]: parseTaipeiDateTime(date + 'T00:00'),
          [Op.lt]: new Date(parseTaipeiDateTime(date + 'T00:00').getTime() + 86400000)
        }
      },
      include: sessionIncludes(),
      order: [
        ['startAt', 'ASC'],
        ['id', 'ASC']
      ]
    }),
    !readOnlySummary && rows.some(a=>a.MakeupLesson) ? MakeupAttempt.findAll({ where:{MakeupLessonId:rows.filter(a=>a.MakeupLesson).map(a=>a.MakeupLesson.id)}, order:[['id','DESC']],raw:true }) : []
  ])
  const [teachers, rooms] = readOnlySummary ? [[], []] : await Promise.all([Teacher.findAll({where:{status:1},attributes:['id','name'],order:[['name','ASC']],raw:true}), Classroom.findAll({where:{isActive:true},attributes:['id','name'],order:[['name','ASC']],raw:true})])
  return {
    count, teachers, rooms,
    targets: targets.map(s => ({ id: s.id, name: sessionLabel(s) })),
    rows: rows.map(raw => {
      const a = raw.toJSON(),
        m = a.MakeupLesson,
        bill = items.find(item => item.ActiveLeaveAttendId === a.id)
      const latest = reviews.find(item => item.AttendId === a.id)
      const review = latest?.attendVersion === a.version ? latest : null
      const compensation = compensationState(a, { makeup: m, review, credit: bill })
      return {
        id: a.id,
        name: a.Student.name,
        original: sessionLabel(a.Calendar),
        originalUrl:
          '/cramschool/attend/courses/' +
          a.Calendar.CourseId +
          '/calendar/' +
          a.CalendarId +
          '/students#roster-' +
          a.StudentId,
        attempts: attempts.filter(attempt=>attempt.MakeupLessonId===m?.id).map(attempt=>({...attempt,stateLabel:({assigned:'已安排',cancelled:'取消',completed:'已完成',missed:'再次缺課'})[attempt.state],attendanceLabel:({present:'出席',excused:'請假',absent:'曠課'})[attempt.attendanceStatus]||'尚未點名',recordedAtText:formatTaipeiDateTime(attempt.recordedAt)})),
        state: m?.state || '',
        category: Object.hasOwn(categories,a.compensationCategory) ? a.compensationCategory : 'review',
        label: Object.hasOwn(categories,a.compensationCategory) ? categories[a.compensationCategory] : categories.review,
        attendVersion: a.version,
        unexcused: a.status === 'absent',
        originalStatus: a.status === 'absent' ? '曠課' : a.status === 'excused' ? '請假' : '已更正',
        version: m?.version ?? 0,
        targetId: m?.TargetCalendarId,
        target: m?.target && sessionLabel(m.target),
        targetUrl: m?.target && `/admin/courses/${m.target.CourseId}/calendar`,
        corrected: !['excused','absent'].includes(a.status),
        compensationConflict: compensation.conflict,
        canChange: m?.state !== 'completed',
        creditReserved: compensation.creditReserved,
        billId: bill?.TuitionBillId,
        credit: bill
          ? '已列帳折抵'
          : review?.decision === 'approved'
            ? '已核准折抵'
            : review?.decision === 'rejected'
              ? '不予折抵'
              : '尚無折抵紀錄'
      }
    })
  }
}

async function update({ attendId, attendVersion, version, state, targetId, actorId, actorSessionVersion, reason, approveUnexcused = false, confirmCrossClass = false, standalone = null, studentConflictKey, studentConflictReason }, existingTransaction = null) {
  const note = readReason(reason)
  if (standalone && (state !== 'scheduled' || targetId)) return false
  if (!['pending', 'scheduled', 'closed'].includes(state) || !Number.isSafeInteger(version) || version < 0 || version >= 2147483647 || !note) return false
  const apply = async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const lock = { transaction, lock: transaction.LOCK.UPDATE }
    const actor = await User.findByPk(actorId, lock)
    if (!isEffectiveAdmin(actor) || !Number.isSafeInteger(actorSessionVersion) || actorSessionVersion < 1 || actor.sessionVersion !== actorSessionVersion) return false
    const a = await Attend.findByPk(attendId, lock)
    if (!a || !validVersion(attendVersion) || a.version !== attendVersion || (!['excused','absent'].includes(a.status) && state !== 'closed')) return false
    const unexcusedApproved = a.status === 'absent' && state !== 'closed'
    if (unexcusedApproved && approveUnexcused !== true) return false
    const original = await Calendar.findByPk(a.CalendarId, lock)
    const course = original && await Course.findByPk(original.CourseId, lock)
    if (!validSession(original) || isStandaloneMakeup(original) || !['scheduled', 'completed'].includes(original.status) || original.endAt > new Date() || Number(course?.isActive) !== 1) return false
    const current = await MakeupLesson.findOne({ where: { AttendId: attendId }, ...lock })
    if ((current?.version ?? 0) !== version || (!current && !['excused','absent'].includes(a.status)) || (current && !['pending', 'scheduled', 'closed'].includes(current.state))) return false
    const compensation = await readCompensation({ MakeupLesson, TuitionLeaveReview, TuitionBillItem }, a, transaction, { makeup: current })
    if (state !== 'closed' && compensation.creditReserved) return false
    if (state !== 'closed') {
      const sourceEnrollments = await loadSessionEnrollments({ Enrollment, SessionEnrollmentGrant }, Op, original, { studentId:a.StudentId, ...lock })
      const source = resolveSessionRoster({ enrollments: sourceEnrollments, attends: [a], startAt: original.startAt }).entries[0]
      if (!source?.canMarkFormal) return false
    }
    let target = null, dest = null, prepared = null, acceptedStudentConflicts = null
    if (state === 'scheduled') {
      const id = standalone ? null : targetId || current?.TargetCalendarId
      if (standalone) {
        prepared = await prepareStandalone({sequelize,Teacher,Classroom,Calendar,TeacherLeaveRequest,TeacherWorkPolicy,TeacherShift},Op,original.CourseId,standalone,transaction,new Date(),{actorId,attendId,attendVersion,version,reason:note})
        if (!prepared) return false
        if (prepared.requiresConfirmation) return prepared
        dest = prepared.data
      } else {
        if (!id || id === a.CalendarId) return false
        dest = await Calendar.findByPk(id, lock)
      }
      const destCourse = dest && await Course.findByPk(dest.CourseId, lock)
      if (!validSession(dest) || !validVersion(dest.version) || dest.startAt < original.endAt || dest.startAt <= new Date() || dest.status !== 'scheduled' || Number(destCourse?.isActive) !== 1) return false
      if (dest.CourseId !== original.CourseId && confirmCrossClass !== true) return false
      if (id && isStandaloneMakeup(dest)) {
        const teacher=await Teacher.findByPk(dest.TeacherId,lock)
        const room=await Classroom.findByPk(dest.ClassroomId,lock)
        if (teacher?.status!==1 || room?.isActive!==true || await TeacherLeaveRequest.findOne({...lock,where:{TeacherId:dest.TeacherId,status:'approved',...overlapWhere(Op,dest)}})) return false
      }
      const enrollments = await loadSessionEnrollments({ Enrollment, SessionEnrollmentGrant }, Op, dest, { studentId:a.StudentId, ...lock })
      const targetAttends = id ? await Attend.findAll({ ...lock, raw: true, where: { CalendarId: id, StudentId: a.StudentId } }) : []
      const linked = await loadSessionMakeups({ MakeupLesson, Attend }, id, Op, transaction)
      const targetRoster = resolveSessionRoster({ enrollments, attends: targetAttends, makeups: linked.filter(m => m.AttendId !== a.id && m.Attend?.StudentId === a.StudentId), startAt: dest.startAt })
      if (targetRoster.entries.length || linked.some(m => !m.Attend?.StudentId)) return false
      // 只有已確認的學生時段衝突可人工放行；歧義資格及硬衝堂仍拒絕。
      const overlaps = await Calendar.findAll({ ...lock, raw:true, where:{...(id?{id:{[Op.ne]:id}}:{}),status:{[Op.in]:['scheduled','completed']},...overlapWhere(Op,dest)} })
      const conflicts = []
      for (const other of overlaps) {
        const periods = await loadSessionEnrollments({ Enrollment, SessionEnrollmentGrant }, Op, other, { studentId:a.StudentId, ...lock })
        const assignments = await loadSessionMakeups({MakeupLesson,Attend},other.id,Op,transaction)
        if (assignments.some(m => !m.Attend?.StudentId)) return false
        const linked = assignments.filter(m => m.AttendId !== a.id && m.Attend.StudentId === a.StudentId)
        const attends = await Attend.findAll({...lock,raw:true,where:{CalendarId:other.id,StudentId:a.StudentId}})
        const rows = resolveSessionRoster({enrollments:periods,makeups:linked,attends,startAt:other.startAt})
        if (rows.orphanCount || rows.entries.some(row => row.needsReview)) return false
        if (rows.entries.length) {
          if (!validSession(other) || !validVersion(other.version) || !Number.isSafeInteger(other.id)) return false
          conflicts.push({calendarId:other.id,courseId:other.CourseId,start:formatTaipeiDateTime(other.startAt),end:formatTaipeiDateTime(other.endAt),key:rosterKey(other,a.StudentId,periods,linked)})
        }
      }
      conflicts.sort((a,b) => a.calendarId-b.calendarId)
      if (conflicts.length) {
        const key = digestOrderedRequest([actorId,a.id,a.version,version,id ?? null,dest.CourseId,dest.TeacherId,dest.ClassroomId ?? null,
          dest.version,dest.startAt,dest.endAt,dest.content ?? null,confirmCrossClass,approveUnexcused,conflicts])
        if (!confirmationAccepted(key,studentConflictKey,studentConflictReason,actorId)) return {requiresStudentConfirmation:true,key,conflicts,targetId:id}
        acceptedStudentConflicts = {conflicts,reason:readReason(studentConflictReason)}
      }
      target = id
    }
    if (prepared && prepared.data.startAt <= new Date()) return false
    let previous = null
    if (current?.state === 'scheduled') {
      const old = await Calendar.findByPk(current.TargetCalendarId, lock)
      if (!validSession(old) || (old.status !== 'cancelled' && (old.status !== 'scheduled' || old.startAt <= new Date()))) return false
      previous = await getActiveAttempt(MakeupAttempt, current, transaction)
      const evidenceTarget = old.status==='cancelled' ? {...((typeof old.get === 'function') ? old.get({plain:true}) : old),status:'scheduled'} : old
      if (!validEvidence(current,previous||attemptData(current,a,old,'legacy_current'),a,evidenceTarget) || previous?.attendanceStatus) return false
      if (!previous) previous = await MakeupAttempt.create(attemptData(current,a,old,'legacy_current'),{transaction})
    }
    if (prepared) {
      dest = await Calendar.create(prepared.data, {transaction})
      target = dest.id
      if (!prepared.room.hasBeenUsed) await prepared.room.update({hasBeenUsed:true},{transaction})
      await AuditLog.create({actorId,entityType:'Calendar',entityId:target,action:'standalone_makeup_created',after:{...prepared.data,warnings:prepared.warnings,sourceAttendId:a.id},reason:note},{transaction})
    }
    if (previous) await previous.update({state:'cancelled',activeMarker:null,version:previous.version+1},{transaction})
    const before = current ? { state: current.state, TargetCalendarId: current.TargetCalendarId, version: current.version, unexcusedApproved: current.unexcusedApproved } : null
    const data = { state, unexcusedApproved, TargetCalendarId: target, version: version + 1, updatedBy: actorId }
    const saved = current ? await current.update(data, { transaction }) : await MakeupLesson.create({ ...data, AttendId: attendId }, { transaction })
    if (state==='scheduled') await MakeupAttempt.create(attemptData({...data,id:current?.id??saved.id},a,dest,'assignment'),{transaction})
    await AuditLog.create({ actorId, entityType: 'MakeupLesson', entityId: current?.id ?? saved.id,
      action: 'decide', before, after: { ...data, AttendId: attendId, confirmCrossClass, studentConflictOverride: acceptedStudentConflicts }, reason: note }, { transaction })
    return true
  }
  // Internal callers can compose a decision inside an already locked lifecycle transaction.
  return existingTransaction ? apply(existingTransaction) : sequelize.transaction(apply)
}
// 補課點名不是普通 Attend；保存來源、目的課堂及版本，供完成交易核對。
async function markAttempt({ courseId, calendarId, makeupId, assignmentVersion, attemptVersion, calendarStartAt, calendarEndAt, rosterKey: suppliedRosterKey, actorId, actorSessionVersion, status, reason='', correctionReason }) {
  if (![courseId,calendarId,makeupId,actorId].every(id=>Number.isSafeInteger(id)&&id>0) || !validVersion(assignmentVersion) || !validVersion(attemptVersion) || !statuses.includes(status) || typeof reason!=='string' || reason.trim().length>255 || (status==='excused'&&!readReason(reason))) return false
  return sequelize.transaction(async transaction=>{
    await lockScheduleWrites(sequelize,transaction)
    const lock={transaction,lock:transaction.LOCK.UPDATE}
    const actor=await User.findByPk(actorId,lock)
    if (!isEnabled(actor)||!Number.isSafeInteger(actorSessionVersion)||actorSessionVersion<1||actor.sessionVersion!==actorSessionVersion) return false
    const admin=isEffectiveAdmin(actor)
    const teachers=admin?[]:await Teacher.findAll({...lock,where:{UserId:actorId},attributes:['id'],limit:2,raw:true})
    const viewer=admin?{isAdmin:true}:teachers.length===1?{teacherId:teachers[0].id}:null
    const target=await Calendar.findByPk(calendarId,lock)
    const course=target&&await Course.findByPk(target.CourseId,lock)
    if (!target || target.CourseId!==courseId || target.status!=='scheduled' || !attendancePermissions(viewer,target,course?.isActive).canCreate || target.startAt.toISOString()!==calendarStartAt || target.endAt.toISOString()!==calendarEndAt) return false
    const perms=attendancePermissions(viewer,target,course?.isActive)
    const lesson=await MakeupLesson.findByPk(makeupId,lock)
    if (!lesson||lesson.state!=='scheduled'||lesson.TargetCalendarId!==calendarId||lesson.version!==assignmentVersion) return false
    const source=await Attend.findByPk(lesson.AttendId,lock)
    if (!source||!isMakeupSource({...((typeof lesson.get==='function')?lesson.get({plain:true}):lesson),Attend:source})) return false
    const original=await Calendar.findByPk(source.CalendarId,lock)
    const originalCourse=original&&await Course.findByPk(original.CourseId,lock)
    if (!validSession(original)||isStandaloneMakeup(original)||!['scheduled','completed'].includes(original.status)||original.endAt>target.startAt||Number(originalCourse?.isActive)!==1) return false
    const sourceEnrollments=await loadSessionEnrollments({ Enrollment, SessionEnrollmentGrant }, Op, original, { studentId:source.StudentId, ...lock })
    if (!resolveSessionRoster({enrollments:sourceEnrollments,attends:[source],startAt:original.startAt}).entries[0]?.canMarkFormal) return false
    const compensation=await readCompensation({MakeupLesson,TuitionLeaveReview,TuitionBillItem},source,transaction,{makeup:lesson})
    if (compensation.creditReserved) return false
    const enrollments=await loadSessionEnrollments({ Enrollment, SessionEnrollmentGrant }, Op, target, { studentId:source.StudentId, ...lock })
    const attends=await Attend.findAll({...lock,raw:true,where:{CalendarId:calendarId,StudentId:source.StudentId}})
    const makeups=await loadSessionMakeups({MakeupLesson,Attend},calendarId,Op,transaction)
    const roster=resolveSessionRoster({enrollments,attends,makeups:makeups.filter(m=>m.Attend?.StudentId===source.StudentId),startAt:target.startAt})
    if (makeups.some(m=>!m.Attend?.StudentId)||roster.entries.length!==1||roster.entries[0].needsReview||roster.entries[0].makeups[0]?.id!==makeupId) return false
    if (suppliedRosterKey !== rosterKey(target, source.StudentId, enrollments, makeups)) return false
    let attempt=await getActiveAttempt(MakeupAttempt,lesson,transaction)
    if (attempt ? !validEvidence(lesson,attempt,source,target)||attempt.version!==attemptVersion : attemptVersion!==0) return false
    const normalized=reason.trim()
    if (attempt?.attendanceStatus===status && attempt.attendanceReason===normalized) return true
    const note=readReason(correctionReason)
    if ((perms.lateReasonRequired||attempt?.attendanceStatus)&&!note) return false
    if (!attempt) attempt=await MakeupAttempt.create(attemptData(lesson,source,target,'legacy_current'),{transaction})
    if (!validEvidence(lesson,attempt,source,target)) throw Error('Invalid makeup attempt evidence')
    const before={attendanceStatus:attempt.attendanceStatus,attendanceReason:attempt.attendanceReason,version:attempt.version}
    const after={attendanceStatus:status,attendanceReason:normalized,recordedBy:actorId,recordedAt:new Date(),version:attempt.version+1}
    await attempt.update(after,{transaction})
    await AuditLog.create({actorId,entityType:'MakeupAttempt',entityId:attempt.id,action:'mark',before,after,reason:note||(admin?'管理員代點補課':'實際教師補課點名')},{transaction})
    return true
  })
}
// 僅更正最新且有完整證據的已完成課堂補課結果；來源缺課不改寫。
async function correctCompletedAttempt({ courseId, calendarId, makeupId, attemptId, assignmentVersion, attemptVersion,
  calendarStartAt, calendarEndAt, actorId, actorSessionVersion, status, reason = '', correctionReason }) {
  const note = readReason(correctionReason)
  if (![courseId, calendarId, makeupId, attemptId, actorId].every(id => Number.isSafeInteger(id) && id > 0) ||
      !validVersion(assignmentVersion) || !validVersion(attemptVersion) || !statuses.includes(status) || !note ||
      typeof reason !== 'string' || reason.trim().length > 255 || (status === 'excused' && !readReason(reason))) return false
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const lock = { transaction, lock: transaction.LOCK.UPDATE }
    const actor = await User.findByPk(actorId, lock)
    if (!isEffectiveAdmin(actor) || !Number.isSafeInteger(actorSessionVersion) || actorSessionVersion < 1 || actor.sessionVersion !== actorSessionVersion) return false
    const target = await Calendar.findByPk(calendarId, lock)
    const targetCourse = target && await Course.findByPk(target.CourseId, lock)
    if (!validSession(target) || target.status !== 'completed' || target.CourseId !== courseId || Number(targetCourse?.isActive) !== 1 ||
        target.startAt.toISOString() !== calendarStartAt || target.endAt.toISOString() !== calendarEndAt) return false
    const lesson = await MakeupLesson.findByPk(makeupId, lock)
    const attempt = await MakeupAttempt.findByPk(attemptId, lock)
    const source = lesson && await Attend.findByPk(lesson.AttendId, lock)
    if (!validResolvedEvidence(lesson, attempt, source, target) || lesson.version !== assignmentVersion || attempt.version !== attemptVersion) return false
    const original = await Calendar.findByPk(source.CalendarId, lock)
    const originalCourse = original && await Course.findByPk(original.CourseId, lock)
    if (!validSession(original) || isStandaloneMakeup(original) || original.status !== 'completed' || original.endAt > target.startAt || Number(originalCourse?.isActive) !== 1) return false
    const enrollments = await loadSessionEnrollments({ Enrollment, SessionEnrollmentGrant }, Op, original, { studentId:source.StudentId, ...lock })
    if (!resolveSessionRoster({ enrollments, attends: [source], startAt: original.startAt }).entries[0]?.canMarkFormal) return false
    if ((await readCompensation({ MakeupLesson, TuitionLeaveReview, TuitionBillItem }, source, transaction, { makeup: lesson })).creditReserved) return false
    // 同一學生不能在目的場次另外具備正式資格或另一筆補課資格。
    const targetEnrollments = await loadSessionEnrollments({ Enrollment, SessionEnrollmentGrant }, Op, target, { studentId:source.StudentId, ...lock })
    const targetAttends = await Attend.findAll({ ...lock, raw: true, where: { CalendarId: calendarId, StudentId: source.StudentId } })
    const others = await MakeupAttempt.findAll({ ...lock, raw: true, where: { CalendarId: calendarId, StudentId: source.StudentId, id: { [Op.ne]: attempt.id } } })
    const linked = await loadSessionMakeups({ MakeupLesson, Attend }, calendarId, Op, transaction)
    if (targetAttends.length || resolveSessionRoster({ enrollments: targetEnrollments, startAt: target.startAt }).entries.length ||
        linked.some(m => !m.Attend?.StudentId || (m.id !== lesson.id && m.Attend.StudentId === source.StudentId)) ||
        others.some(a => ['assigned', 'completed', 'missed'].includes(a.state))) return false
    const normalized = reason.trim()
    if (attempt.attendanceStatus === status && attempt.attendanceReason === normalized) return true
    const mark = { attendanceStatus: status, attendanceReason: normalized, recordedBy: actorId, recordedAt: new Date() }
    const result = outcome(mark)
    const before = { attempt: { attendanceStatus: attempt.attendanceStatus, attendanceReason: attempt.attendanceReason,
      recordedBy: attempt.recordedBy, recordedAt: attempt.recordedAt, state: attempt.state, activeMarker: attempt.activeMarker,
      resolutionVersion: attempt.resolutionVersion ?? null, version: attempt.version },
      lesson: { state: lesson.state, TargetCalendarId: lesson.TargetCalendarId, version: lesson.version } }
    const after = { attempt: { ...mark, state: result.attemptState, activeMarker: result.activeMarker, resolutionVersion: lesson.version + 1, version: attempt.version + 1 },
      lesson: { state: result.lessonState, TargetCalendarId: result.activeMarker === 1 ? calendarId : null, version: lesson.version + 1, updatedBy: actorId } }
    await attempt.update(after.attempt, { transaction })
    await lesson.update(after.lesson, { transaction })
    await AuditLog.create({ actorId, entityType: 'MakeupAttempt', entityId: attempt.id, action: 'correct_completed', before, after, reason: note }, { transaction })
    return true
  })
}
async function getStudentMakeupIds(studentId, startAt, endAt) {
  const rows = await MakeupLesson.findAll({
    attributes: ['TargetCalendarId', 'unexcusedApproved'],
    where: { state: { [Op.in]: ['scheduled', 'completed'] } },
    include: [
      { model: Attend, attributes: ['status'], required: true, where: { StudentId: studentId, status: { [Op.in]: ['excused','absent'] } } },
      {
        model: Calendar,
        as: 'target',
        required: true,
        attributes: [],
        where: overlapWhere(Op, { startAt, endAt })
      }
    ],
    raw: true, nest: true
  })
  return new Set(rows.filter(isMakeupSource).map(row => row.TargetCalendarId))
}

module.exports = { list, update, markAttempt, correctCompletedAttempt, getStudentMakeupIds }
