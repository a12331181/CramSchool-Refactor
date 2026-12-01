const {runWriteTransaction}=require('../utils/writeTransaction')
const {lockScheduleWrites}=require('../utils/scheduleWriteLock')
const {isEnabled,isEffectiveAdmin,readReason}=require('../utils/accountLifecycle')
const {validId}=require('../utils/workPolicy')
const {getTaipeiDate,getTaipeiMonthRange}=require('../utils/date')
const {monthWindow}=require('../utils/shiftPlan')
const {overlapWhere}=require('../utils/scheduleInterval')
const {buildMonth}=require('../utils/monthlyTeacherAttendance')
function createTeacherAttendanceReviewService({sequelize,User,Teacher,TeacherWorkPolicy,TeacherShift,TeacherClockEvent,TeacherClockCorrection,TeacherLeaveRequest,Calendar,TeacherAttendanceReview,AuditLog,Op,now=()=>new Date()}){
  async function readMonth(teacherId,month,opts={}){
    const window=monthWindow(month),range=getTaipeiMonthRange(month)
    const dayWhere={TeacherId:teacherId,workDate:{[Op.between]:[window.start,window.end]}}
    const periodWhere={TeacherId:teacherId,...overlapWhere(Op,{startAt:range.monthStartAt,endAt:range.nextMonthStartAt})}
    const policies=await TeacherWorkPolicy.findAll({...opts,where:{TeacherId:teacherId,effectiveOn:{[Op.lte]:window.end}},order:[['effectiveOn','ASC']],raw:true})
    const shifts=await TeacherShift.findAll({...opts,where:dayWhere,order:[['workDate','ASC']],raw:true})
    const events=await TeacherClockEvent.findAll({...opts,where:dayWhere,order:[['occurredAt','ASC'],['id','ASC']],raw:true})
    const corrections=await TeacherClockCorrection.findAll({...opts,where:dayWhere,order:[['id','ASC']],raw:true})
    const leaves=await TeacherLeaveRequest.findAll({...opts,where:periodWhere,attributes:['id','version','status','startAt','endAt'],order:[['id','ASC']],raw:true})
    const sessions=await Calendar.findAll({...opts,where:{...periodWhere,status:{[Op.in]:['scheduled','completed']}},attributes:['id','version','status','startAt','endAt'],order:[['id','ASC']],raw:true})
    const data=buildMonth({month,today:getTaipeiDate(now()),policies,shifts,events,corrections,leaves,sessions})
    const history=await TeacherAttendanceReview.findAll({...opts,where:{TeacherId:teacherId,month},order:[['revision','DESC']],raw:true})
    const latest=history[0]??null,stale=Boolean(latest&&latest.sourceDigest!==data.sourceDigest)
    return {...data,history,latest,stale,reviewStatus:!latest?'unreviewed':stale?'stale':latest.status}
  }
  async function list(teacherId,month,viewer){
    if(!validId(teacherId)||!monthWindow(month)||!isEnabled(viewer))return null
    const teacher=await Teacher.findByPk(teacherId,{attributes:['id','name','UserId','status'],raw:true})
    if(!teacher||(!isEffectiveAdmin(viewer)&&teacher.UserId!==viewer.id))return null
    return {teacher:{id:teacher.id,name:teacher.name,status:teacher.status},...await readMonth(teacherId,month)}
  }
  async function overview(month,viewer){
    if(!monthWindow(month)||!isEffectiveAdmin(viewer))return null
    const teachers=await Teacher.findAll({attributes:['id','name','status'],raw:true,order:[['id','ASC']]})
    const rows=[]
    for(const teacher of teachers){const data=await readMonth(teacher.id,month);rows.push({...teacher,reviewStatus:data.reviewStatus,issueDays:data.snapshot.issueDays,pairedDurationMs:data.snapshot.pairedDurationMs})}
    return rows
  }
  async function review({teacherId,month,actor,basis,expectedId,reason}){
    reason=readReason(reason)
    if(!actor||![actor.id,actor.sessionVersion,teacherId].every(validId)||!monthWindow(month)||!reason||!(/^[a-f0-9]{64}$/.test(basis??''))||!(expectedId===0||validId(expectedId)))return{ok:false,code:'INVALID_REVIEW'}
    if(month>=getTaipeiDate(now()).slice(0,7))return{ok:false,code:'MONTH_OPEN'}
    return runWriteTransaction(sequelize,{},async transaction=>{
      await lockScheduleWrites(sequelize,transaction)
      const opts={transaction,lock:transaction.LOCK.UPDATE},user=await User.findByPk(actor.id,opts)
      if(!isEffectiveAdmin(user)||user.sessionVersion!==actor.sessionVersion)return{ok:false,code:'FORBIDDEN'}
      if(!await Teacher.findByPk(teacherId,opts))return{ok:false,code:'FORBIDDEN'}
      const data=await readMonth(teacherId,month,opts)
      if(!data.closed)return{ok:false,code:'MONTH_OPEN'}
      if(data.sourceDigest!==basis||(data.latest?.id??0)!==expectedId)return{ok:false,code:'REVIEW_STALE'}
      if(data.latest&&!data.stale)return{ok:true,id:data.latest.id,replay:true}
      const revision=(data.latest?.revision??0)+1
      if(!validId(revision))return{ok:false,code:'INVALID_REVIEW'}
      const status=data.snapshot.issueDays?'reviewed_with_issues':'reviewed'
      const row=await TeacherAttendanceReview.create({TeacherId:teacherId,month,revision,sourceDigest:data.sourceDigest,snapshot:data.snapshot,status,reviewedBy:actor.id,reason,reviewedAt:now()},{transaction})
      await AuditLog.create({actorId:actor.id,entityType:'TeacherAttendanceReview',entityId:row.id,action:'review',before:data.latest?{id:data.latest.id,revision:data.latest.revision,sourceDigest:data.latest.sourceDigest}:null,after:{month,revision,status,sourceDigest:data.sourceDigest,issueDays:data.snapshot.issueDays},reason},{transaction})
      return{ok:true,id:row.id,status}
    })
  }
  return {readMonth,list,overview,review}
}
function teacherAttendanceReviewService() {
  const models = require('../models')
  require('../utils/workforceUtc').assertWorkforceUtc(models.sequelize)
  return createTeacherAttendanceReviewService({ ...models, Op: require('sequelize').Op })
}
module.exports={createTeacherAttendanceReviewService,teacherAttendanceReviewService}
