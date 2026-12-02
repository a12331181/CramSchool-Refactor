const { Op } = require('sequelize')
const models = require('../models')
const { sequelize, Calendar, Course, Student, Enrollment, Attend, MakeupAttempt, SessionEnrollmentGrant, TuitionBill, User, AuditLog } = models
const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { isEffectiveAdmin, readReason } = require('../utils/accountLifecycle')
const { isWritableVersion } = require('../utils/writeRequest')
const { isStandaloneMakeup } = require('../utils/sessionKind')
const { validSession } = require('../policies/sessionAccess')
const { getTaipeiDate, getTaipeiMonthRange } = require('../utils/date')
const { getMonthEnrollmentState, candidateEnrollments, assertEnrollmentUtc } = require('./courseSessionEnrollmentRules')
const { loadSessionEnrollments } = require('./sessionEnrollmentGrantRules')
const { loadSessionMakeups } = require('./sessionRosterRules')
const { readCompensation } = require('./absenceCompensationRules')
const { overlapWhere } = require('../utils/scheduleInterval')
const isId = id => Number.isSafeInteger(id) && id > 0

// 限定已開始的正式課堂、真實選課關係及同月計費；已出帳或來源不明先拒絕，不自動補費或改寫歷史。
async function grantSessionEligibility({ courseId, calendarId, studentId, enrollmentId, calendarVersion, calendarStartAt, calendarEndAt,
  actorId, actorSessionVersion, reason }) {
  const note = readReason(reason)
  if (![courseId,calendarId,studentId,enrollmentId,actorId].every(isId) || !isWritableVersion(calendarVersion,2147483647) || !note || !isId(actorSessionVersion)) return { ok:false, code:'INVALID_INPUT' }
  assertEnrollmentUtc(sequelize)
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize,transaction)
    const lock = { transaction, lock:transaction.LOCK.UPDATE }
    const actor = await User.findByPk(actorId,lock)
    if (!isEffectiveAdmin(actor) || actor.sessionVersion !== actorSessionVersion) return {ok:false,code:'FORBIDDEN'}
    const student = await Student.findByPk(studentId,lock)
    const course = await Course.findByPk(courseId,lock)
    const calendar = await Calendar.findByPk(calendarId,lock)
    if (!student || Number(course?.isActive)!==1 || !validSession(calendar) || isStandaloneMakeup(calendar) || calendar.CourseId!==courseId ||
        !['scheduled','completed'].includes(calendar.status) || calendar.startAt>new Date() || calendar.version!==calendarVersion ||
        calendar.startAt.toISOString()!==calendarStartAt || calendar.endAt.toISOString()!==calendarEndAt) return {ok:false,code:'SESSION_UNAVAILABLE'}
    if (calendar.status === 'scheduled' && Number(student.status) !== 1) return {ok:false,code:'SOURCE_REQUIRES_REVIEW'}
    const enrollment = await Enrollment.findByPk(enrollmentId,{...lock,raw:true})
    const billingMonth = getTaipeiDate(calendar.startAt).slice(0,7)
    if (!enrollment || enrollment.StudentId!==studentId || enrollment.CourseId!==courseId ||
        getMonthEnrollmentState(enrollment,getTaipeiMonthRange(billingMonth))!=='in_month') return {ok:false,code:'SOURCE_REQUIRES_REVIEW'}
    const prior = await SessionEnrollmentGrant.findOne({...lock,where:{CalendarId:calendarId,StudentId:studentId}})
    if (prior) return {ok:false,code:'GRANT_EXISTS'}
    const periods = await loadSessionEnrollments(models,Op,calendar,{studentId,...lock})
    // 先不覆蓋正常或歧義選課；本版僅處理已確認的同月選課、但該堂時間不在原有效期間。
    if (candidateEnrollments(periods,calendar.startAt).length) return {ok:false,code:'ROSTER_REQUIRES_REVIEW'}
    const attend = await Attend.findOne({...lock,where:{CalendarId:calendarId,StudentId:studentId}})
    if ((calendar.status==='completed' && !attend) || (attend && (attend.EnrollmentId!==enrollmentId || !['present','excused','absent'].includes(attend.status)))) return {ok:false,code:'SOURCE_REQUIRES_REVIEW'}
    if (attend) {
      const state = await readCompensation(models,attend,transaction)
      if (state.makeupReserved || state.creditReserved) return {ok:false,code:'COMPENSATION_RESERVED'}
    }
    if ((await loadSessionMakeups(models,calendarId,Op,transaction)).some(m=>!m.Attend?.StudentId || m.Attend.StudentId===studentId) ||
        await MakeupAttempt.findOne({...lock,where:{CalendarId:calendarId,StudentId:studentId,state:{[Op.in]:['assigned','completed','missed']}}})) return {ok:false,code:'ROSTER_REQUIRES_REVIEW'}
    if (await TuitionBill.findOne({...lock,where:{StudentId:studentId,billingMonth,status:'issued'}})) return {ok:false,code:'BILL_ALREADY_ISSUED'}
    const overlaps = await Calendar.findAll({...lock,raw:true,where:{id:{[Op.ne]:calendarId},status:{[Op.in]:['scheduled','completed']},...overlapWhere(Op,calendar)}})
    for (const other of overlaps) {
      const otherPeriods = await loadSessionEnrollments(models,Op,other,{studentId,...lock})
      if (candidateEnrollments(otherPeriods,other.startAt).length || (await loadSessionMakeups(models,other.id,Op,transaction)).some(m=>!m.Attend?.StudentId || m.Attend.StudentId===studentId) ||
          await Attend.findOne({...lock,where:{CalendarId:other.id,StudentId:studentId}})) return {ok:false,code:'STUDENT_CONFLICT'}
    }
    const data = {CalendarId:calendarId,CourseId:courseId,StudentId:studentId,EnrollmentId:enrollmentId,
      calendarVersion,startAt:calendar.startAt,endAt:calendar.endAt,grantedBy:actorId,reason:note}
    const grant = await SessionEnrollmentGrant.create(data,{transaction})
    await AuditLog.create({actorId,entityType:'SessionEnrollmentGrant',entityId:grant.id,action:'grant',after:data,reason:note},{transaction})
    return {ok:true,grantId:grant.id}
  })
}
module.exports = { grantSessionEligibility }
