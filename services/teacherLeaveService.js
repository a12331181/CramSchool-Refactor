const {runWriteTransaction}=require('../utils/writeTransaction')
const {lockScheduleWrites}=require('../utils/scheduleWriteLock')
const {isEnabled,isEffectiveAdmin,readReason}=require('../utils/accountLifecycle')
const {validId,validDate}=require('../utils/workPolicy')
const {isWritableVersion}=require('../utils/writeRequest')
const {parseTaipeiDateTime,getTaipeiDate}=require('../utils/date')
const {overlapWhere}=require('../utils/scheduleInterval')
const STATUS=require('../constants/teacherStatus')
function createTeacherLeaveService({sequelize,User,Teacher,TeacherLeaveType,TeacherLeaveRequest,Calendar,AuditLog,Op,now=()=>new Date()}){
  async function write(actor,adminOnly,fn){
    if(!actor||![actor.id,actor.sessionVersion].every(validId))return{ok:false,code:'FORBIDDEN'}
    return runWriteTransaction(sequelize,{},async transaction=>{
      await lockScheduleWrites(sequelize,transaction)
      const opts={transaction,lock:transaction.LOCK.UPDATE},user=await User.findByPk(actor.id,opts)
      if(!isEnabled(user)||user.sessionVersion!==actor.sessionVersion||(adminOnly&&!isEffectiveAdmin(user)))return{ok:false,code:'FORBIDDEN'}
      return fn(user,opts,transaction)
    })
  }
  async function typeChange({actor,name,id,version,active,reason}){
    reason=readReason(reason)
    if(!reason||(!id&&(!readReason(name)||name.trim().length>80))||(id&&(!validId(id)||!isWritableVersion(version,2147483647)||typeof active!=='boolean')))return{ok:false,code:'INVALID_LEAVE'}
    return write(actor,true,async(user,opts,transaction)=>{
      let row,before=null
      if(id){row=await TeacherLeaveType.findByPk(id,opts);if(!row||row.version!==version)return{ok:false,code:'STALE'};before={isActive:row.isActive,version:row.version};await row.update({isActive:active,version:version+1},{transaction})}
      else{if(await TeacherLeaveType.findOne({...opts,where:{name:name.trim()}}))return{ok:false,code:'DUPLICATE'};row=await TeacherLeaveType.create({name:name.trim(),isActive:true,version:0},{transaction})}
      await AuditLog.create({actorId:actor.id,entityType:'TeacherLeaveType',entityId:row.id,action:id?'toggle':'create',before,after:{name:row.name,isActive:row.isActive,version:row.version},reason},{transaction})
      return{ok:true,id:row.id}
    })
  }
  async function submit({teacherId,actor,typeId,start,end,reason}){
    const startAt=parseTaipeiDateTime(start),endAt=parseTaipeiDateTime(end);reason=readReason(reason)
    if(!validId(teacherId)||!validId(typeId)||!startAt||!endAt||!validDate(getTaipeiDate(startAt))||!validDate(getTaipeiDate(endAt))||startAt>=endAt||!reason)return{ok:false,code:'INVALID_LEAVE'}
    return write(actor,false,async(user,opts,transaction)=>{
      const teacher=await Teacher.findByPk(teacherId,opts)
      if(!teacher||teacher.status===STATUS.LEFT||(!isEffectiveAdmin(user)&&teacher.UserId!==actor.id))return{ok:false,code:'FORBIDDEN'}
      const type=await TeacherLeaveType.findByPk(typeId,opts)
      if(!type||!type.isActive)return{ok:false,code:'INVALID_LEAVE'}
      const overlap=await TeacherLeaveRequest.findOne({...opts,where:{TeacherId:teacherId,status:{[Op.in]:['pending','approved']},...overlapWhere(Op,{startAt,endAt})}})
      if(overlap)return{ok:false,code:'DUPLICATE'}
      const row=await TeacherLeaveRequest.create({TeacherId:teacherId,TeacherLeaveTypeId:typeId,typeName:type.name,startAt,endAt,reason,requestedBy:actor.id,status:'pending',version:0,createdAt:now()},{transaction})
      await AuditLog.create({actorId:actor.id,entityType:'TeacherLeaveRequest',entityId:row.id,action:'request',after:{TeacherId:teacherId,typeId,startAt,endAt,status:'pending'},reason},{transaction})
      return{ok:true,id:row.id}
    })
  }
  async function review({teacherId,actor,id,version,decision,reason}){
    reason=readReason(reason)
    if(![teacherId,id].every(validId)||!isWritableVersion(version,2147483647)||!['approved','rejected','revoked'].includes(decision)||!reason)return{ok:false,code:'INVALID_LEAVE'}
    return write(actor,true,async(user,opts,transaction)=>{
      const teacher=await Teacher.findByPk(teacherId,opts),row=await TeacherLeaveRequest.findByPk(id,opts)
      if(!teacher||!row||row.TeacherId!==teacherId||row.version!==version||(decision==='revoked'?row.status!=='approved':row.status!=='pending'))return{ok:false,code:'STALE'}
      if(teacher.UserId===actor.id)return{ok:false,code:'SELF_REVIEW'}
      if(decision==='approved'){
        if(await TeacherLeaveRequest.findOne({...opts,where:{TeacherId:teacherId,status:'approved',...overlapWhere(Op,row)}}))return{ok:false,code:'DUPLICATE'}
        // 已完成場次不可因事後核准請假被重寫；待管理員核對實際事實。
        if(await Calendar.findOne({...opts,where:{TeacherId:teacherId,status:'completed',...overlapWhere(Op,row)}}))return{ok:false,code:'COMPLETED_CONFLICT'}
      }
      const before={status:row.status,version:row.version,reviewedBy:row.reviewedBy,reviewReason:row.reviewReason,reviewedAt:row.reviewedAt}
      const after={status:decision,version:version+1,reviewedBy:actor.id,reviewReason:reason,reviewedAt:now()}
      await row.update(after,{transaction});await AuditLog.create({actorId:actor.id,entityType:'TeacherLeaveRequest',entityId:id,action:'review',before,after,reason},{transaction})
      return{ok:true,id}
    })
  }
  async function list(teacherId,viewer){
    if(!validId(teacherId)||!isEnabled(viewer))return null
    const teacher=await Teacher.findByPk(teacherId,{raw:true,attributes:['id','name','UserId','status']})
    if(!teacher||(!isEffectiveAdmin(viewer)&&teacher.UserId!==viewer.id))return null
    const requests=await TeacherLeaveRequest.findAll({where:{TeacherId:teacherId},order:[['id','DESC']],raw:true})
    const types=await TeacherLeaveType.findAll({where:isEffectiveAdmin(viewer)?{}:{isActive:true},order:[['name','ASC']],raw:true})
    const conflicts=[]
    for(const row of requests.filter(r=>r.status==='approved')){
      const sessions=await Calendar.findAll({where:{TeacherId:teacherId,status:'scheduled',...overlapWhere(Op,row)},attributes:['id','CourseId','startAt','endAt'],raw:true})
      for(const session of sessions)conflicts.push({leaveId:row.id,...session})
    }
    return{teacher:{id:teacher.id,name:teacher.name,status:teacher.status},requests,types,conflicts,isOwner:teacher.UserId===viewer.id}
  }
  return{typeChange,submit,review,list}
}
function teacherLeaveService() {
  const models = require('../models')
  require('../utils/workforceUtc').assertWorkforceUtc(models.sequelize)
  return createTeacherLeaveService({ ...models, Op: require('sequelize').Op })
}
module.exports={createTeacherLeaveService,teacherLeaveService}
