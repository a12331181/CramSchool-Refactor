const { STANDALONE_MAKEUP } = require('../utils/sessionKind')
const { parseTaipeiDateTime } = require('../utils/date')
const { isAllowedSessionDuration } = require('../utils/sessionDuration')
const { overlapWhere } = require('../utils/scheduleInterval')
const { loadScheduleWarnings } = require('../utils/workforceSchedule')
const { assertWorkforceUtc } = require('../utils/workforceUtc')
const { digestOrderedRequest } = require('../utils/writeRequest')
const { confirmationAccepted } = require('../utils/scheduleConflictConfirmation')

// 不建立虛設班級，先驗證資源，所有寫入由呼叫端與第一位補課學生同一交易完成。
async function prepareStandalone(models, Op, courseId, input, transaction, now = new Date(), basis = {}) {
  const { sequelize, Teacher, Classroom, Calendar, TeacherLeaveRequest, TeacherWorkPolicy, TeacherShift } = models
  assertWorkforceUtc(sequelize)
  const { teacherId, classroomId, content, conflictKey } = input || {}
  const startAt = parseTaipeiDateTime(input?.startAt), endAt = parseTaipeiDateTime(input?.endAt)
  if (![teacherId,classroomId,courseId].every(id=>Number.isSafeInteger(id)&&id>0) || !startAt || !endAt || startAt <= now || !isAllowedSessionDuration(startAt,endAt) || typeof content!=='string' || !content.trim() || content.trim().length>40) return null
  const lock = { transaction, lock:transaction.LOCK.UPDATE }
  const teacher = await Teacher.findByPk(teacherId,lock)
  const room = await Classroom.findByPk(classroomId,lock)
  if (teacher?.status!==1 || room?.isActive!==true) return null
  const slot = {startAt,endAt,content:content.trim()}
  const conflicts = await Calendar.findAll({...lock,raw:true,where:{status:{[Op.in]:['scheduled','completed']},[Op.or]:[{CourseId:courseId},{TeacherId:teacherId},{ClassroomId:classroomId}],...overlapWhere(Op,slot)}})
  if (conflicts.length) return null
  const workforce=await loadScheduleWarnings({TeacherLeaveRequest,TeacherWorkPolicy,TeacherShift,Op},teacherId,[slot],transaction)
  if (workforce.blocked.length) return null
  if (workforce.warnings.length) {
    const key=digestOrderedRequest([courseId,teacherId,classroomId,startAt.toISOString(),endAt.toISOString(),slot.content,basis.actorId,basis.attendId,basis.attendVersion,basis.version,workforce.warnings])
    if (!confirmationAccepted(key,conflictKey,basis.reason,basis.actorId)) return {requiresConfirmation:true,key,warnings:workforce.warnings}
  }
  return {room,warnings:workforce.warnings,data:{...slot,CourseId:courseId,TeacherId:teacherId,ClassroomId:classroomId,sessionKind:STANDALONE_MAKEUP,status:'scheduled',version:0,date:null,period:null,isActive:false}}
}
module.exports={prepareStandalone}
