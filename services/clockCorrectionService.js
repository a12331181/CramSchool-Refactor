const { runWriteTransaction } = require('../utils/writeTransaction')
const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { isEnabled, isEffectiveAdmin, readReason } = require('../utils/accountLifecycle')
const { validId, validDate, effectivePolicy } = require('../utils/workPolicy')
const STATUS = require('../constants/teacherStatus')
const { getTaipeiDate } = require('../utils/date')
const { parseProposal, effectiveDay } = require('../utils/clockCorrection')
function createClockCorrectionService({ sequelize, User, Teacher, TeacherClockEvent, TeacherClockCorrection, TeacherWorkPolicy, AuditLog, now = () => new Date() }) {
  async function readDay(teacherId, day, opts = {}) {
    const where = { TeacherId: teacherId, workDate: day }
    const raw = await TeacherClockEvent.findAll({ ...opts, where, order: [['occurredAt','ASC'],['id','ASC']], raw:true })
    const corrections = await TeacherClockCorrection.findAll({ ...opts, where, order: [['id','ASC']], raw:true })
    return { raw, corrections, ...effectiveDay(raw, corrections, day) }
  }
  async function withWrite({ teacherId, day, actor }, adminOnly, fn, actualWork = false) {
    if (!actor || ![teacherId,actor.id,actor.sessionVersion].every(validId) || !validDate(day) ) return { ok:false, code:'INVALID_CORRECTION' }
    return runWriteTransaction(sequelize, {}, async transaction => {
      await lockScheduleWrites(sequelize,transaction)
      const opts = { transaction, lock:transaction.LOCK.UPDATE }
      const stamp = now(), currentDay = getTaipeiDate(stamp)
      if (day > currentDay || (!actualWork && day === currentDay)) return {ok:false,code:'INVALID_CORRECTION'}
      const user = await User.findByPk(actor.id,opts)
      if (!isEnabled(user) || user.sessionVersion !== actor.sessionVersion || (adminOnly && !isEffectiveAdmin(user))) return { ok:false, code:'FORBIDDEN' }
      const teacher = await Teacher.findByPk(teacherId,opts)
      if (!teacher || (!isEffectiveAdmin(user) && teacher.UserId !== actor.id)) return { ok:false, code:'FORBIDDEN' }
      if (adminOnly && teacher.UserId === actor.id) return {ok:false,code:'SELF_REVIEW'}
      if (actualWork) {
        if (day === currentDay && teacher.status !== STATUS.ACTIVE) return {ok:false,code:'FORBIDDEN'}
        if (teacher.UserId !== actor.id) return {ok:false,code:'FORBIDDEN'}
        const policies = await TeacherWorkPolicy.findAll({...opts,where:{TeacherId:teacherId},raw:true})
        if (effectivePolicy(policies,day)?.mode !== 'teaching_only') return {ok:false,code:'INVALID_POLICY'}
      }
      const data = await readDay(teacherId,day,opts)
      return fn(data,transaction,opts,stamp)
    })
  }
  async function submit(input, actualWork = false) {
    const { teacherId, day, actor } = input, direct = actualWork ? false : input.direct === true
    const reason = readReason(input.reason), proposedEvents = parseProposal(input.proposal,day)
    if (!reason || !proposedEvents || !/^[a-f0-9]{64}$/.test(input.basis ?? '')) return { ok:false, code:'INVALID_CORRECTION' }
    return withWrite(input,direct,async (data,transaction,opts,stamp) => {
      if (actualWork && proposedEvents.some(e=>new Date(e.occurredAt)>stamp)) return {ok:false,code:'INVALID_CORRECTION'}
      if (data.basis !== input.basis) return { ok:false, code:'CORRECTION_STALE' }
      if (data.corrections.some(c=>c.status==='pending')) return { ok:false, code:'CORRECTION_PENDING' }
      const row = await TeacherClockCorrection.create({ TeacherId:teacherId, workDate:day, requestedBy:actor.id, proposedEvents, basis:data.basis, reason,
        status:direct?'approved':'pending', reviewedBy:direct?actor.id:null, reviewReason:direct?reason:null, reviewedAt:direct?stamp:null, createdAt:stamp },{ transaction })
      await AuditLog.create({ actorId:actor.id, entityType:'TeacherClockCorrection', entityId:row.id, action:direct?'admin_record':'request', before:{ basis:data.basis, correctionId:data.correctionId }, after:{ proposedEvents, status:direct?'approved':'pending' }, reason },{ transaction })
      return { ok:true,id:row.id }
    },actualWork)
  }
  async function review(input) {
    const { actor, correctionId, decision } = input, reason = readReason(input.reason)
    if (!validId(correctionId) || !['approved','rejected'].includes(decision) || !reason) return {ok:false,code:'INVALID_CORRECTION'}
    return withWrite(input,true,async (data,transaction,opts)=>{
      const pending=data.corrections.find(c=>c.id===correctionId)
      if (!pending || pending.status!=='pending') return {ok:false,code:'CORRECTION_STALE'}
      if (decision==='approved' && pending.basis!==data.basis) return {ok:false,code:'CORRECTION_STALE'}
      const row=await TeacherClockCorrection.findByPk(correctionId,opts)
      await row.update({status:decision,reviewedBy:actor.id,reviewReason:reason,reviewedAt:now()},{transaction})
      await AuditLog.create({actorId:actor.id,entityType:'TeacherClockCorrection',entityId:correctionId,action:'review',before:{status:'pending'},after:{status:decision},reason},{transaction})
      return {ok:true,id:correctionId}
    })
  }
  async function list(teacherId,day,viewer) {
    if (!validId(teacherId)||!validDate(day)||!isEnabled(viewer)) return null
    const teacher=await Teacher.findByPk(teacherId,{raw:true,attributes:['id','UserId']})
    if (!teacher||(!isEffectiveAdmin(viewer)&&teacher.UserId!==viewer.id)) return null
    return {...await readDay(teacherId,day),isOwner:teacher.UserId===viewer.id}
  }
  return { submit,submitActualWork: input=>submit(input,true),review,list,readDay }
}
function clockCorrectionService() {
  const models = require('../models')
  require('../utils/workforceUtc').assertWorkforceUtc(models.sequelize)
  return createClockCorrectionService(models)
}
module.exports={createClockCorrectionService,clockCorrectionService}
