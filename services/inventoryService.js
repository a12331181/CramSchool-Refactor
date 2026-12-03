const {isEffectiveAdmin,sessionIdentity,matchesSessionIdentity}=require('../utils/accountLifecycle')
const {lockScheduleWrites}=require('../utils/scheduleWriteLock')
const {runWriteTransaction}=require('../utils/writeTransaction')
const {isRequestKey,digestOrderedRequest}=require('../utils/writeRequest')
const {MAX,metadata,movement,correction,destination,transferBalances,safetyStock,lowStock,active,fail,ok,readReason,readNonNegativeInt32:integer,readPositiveId:id}=require('./inventoryRules')
function createInventoryService(db,now=()=>new Date()){
 const {sequelize,User,Teacher,Course,CourseInventory,InventoryMovement,InventoryTransfer,AuditLog}=db
 async function scope(viewer,transaction){
  // 單一讀取授權：總覽、班級、異動明細、移轉選項均使用目前資料庫身分。
  const identity=sessionIdentity(viewer)
  if(!identity)return null
  const user=await User.findByPk(identity.id,{transaction,raw:true})
  if(!matchesSessionIdentity(user,identity))return null
  if(isEffectiveAdmin(user))return {admin:true,where:{}}
  const teachers=await Teacher.findAll({where:{UserId:user.id},attributes:['id'],limit:2,raw:true,transaction})
  return teachers.length===1?{admin:false,where:{TeacherId:teachers[0].id}}:null
 }
 async function courses(viewer){
  return sequelize.transaction(async transaction=>{
   const s=await scope(viewer,transaction)
   return s?Course.findAll({where:s.where,attributes:['id','name','courseNo','isActive'],order:[['id','ASC']],raw:true,transaction}):[]
  })
 }
 async function read(viewer,courseId,itemId=null,page=1){
  return sequelize.transaction(async transaction=>{
   const s=await scope(viewer,transaction)
   if(!s)return null
   const course=await Course.findOne({where:{...s.where,id:courseId},raw:true,transaction})
   if(!course)return null
   const canManage=s.admin&&active(course)
   if(itemId!==null){
    const item=await CourseInventory.findOne({where:{id:itemId,CourseId:courseId},raw:true,transaction})
    if(!item)return null
    const result=await InventoryMovement.findAndCountAll({where:{CourseInventoryId:itemId},order:[['id','DESC']],limit:50,offset:(page-1)*50,raw:true,transaction})
    const ids=result.rows.map(r=>r.id)
    const rows=ids.length?await InventoryMovement.findAll({where:{CourseInventoryId:itemId,CorrectsMovementId:ids},attributes:['CorrectsMovementId'],raw:true,transaction}):[]
    const corrected=new Set(rows.map(r=>r.CorrectsMovementId).filter(Boolean))
    return {course,canManage,item:{...item,thresholdSet:Number.isInteger(item.safetyStock),low:active(course)&&lowStock(item)},movements:result.rows.map(r=>({...r,canCorrect:canManage&&active(item)&&!corrected.has(r.id)&&['initial','in','out','return','count'].includes(r.kind),corrected:corrected.has(r.id)})),count:result.count}
   }
   const items=await CourseInventory.findAll({where:{CourseId:courseId},order:[['name','ASC'],['id','ASC']],raw:true,transaction})
   return {course,canManage,items:items.map(item=>({...item,thresholdSet:Number.isInteger(item.safetyStock),low:active(course)&&lowStock(item)}))}
  })
 }
 // 與關課/刪課同一 ScheduleWrites 鎖順序；跨班一律先排序鎖 Course，再排序鎖教材。
 async function write(viewer,courseIds,work){
  if(!isEffectiveAdmin(viewer)||!Number.isInteger(viewer.sessionVersion)||viewer.sessionVersion<1)return fail('FORBIDDEN')
  return runWriteTransaction(sequelize,{},async transaction=>{
   await lockScheduleWrites(sequelize,transaction)
   const locked={transaction,lock:transaction.LOCK.UPDATE}
   const user=await User.findByPk(viewer.id,locked)
   if(!isEffectiveAdmin(user)||user.sessionVersion!==viewer.sessionVersion)return fail('FORBIDDEN')
   const courses=new Map()
   for(const courseId of [...new Set(courseIds)].sort((a,b)=>a-b)){
    const course=await Course.findByPk(courseId,locked)
    if(!course)return fail('NOT_FOUND')
    courses.set(courseId,course)
   }
   return work({transaction,locked,user,courses})
  })
 }
 async function audit(ctx,item,action,before,after,reason){
  await AuditLog.create({actorId:ctx.user.id,entityType:'CourseInventory',entityId:item.id,action,before,after,reason},{transaction:ctx.transaction})
 }
 async function append(ctx,item,kind,delta,balanceAfter,reason,extra={}){
  const row=await InventoryMovement.create({CourseInventoryId:item.id,actorId:ctx.user.id,kind,delta,balanceAfter,name:item.name,unit:item.unit,reason,occurredAt:now(),...extra},{transaction:ctx.transaction})
  await item.update({quantity:balanceAfter,version:item.version+1},{transaction:ctx.transaction})
  return row
 }
 async function create(viewer,courseId,body){
  const fields=metadata(body),quantity=integer(body.quantity),reason=readReason(body.reason),threshold=safetyStock(body.safetyStock)
  if(!fields||!Number.isInteger(quantity)||!reason||Number.isNaN(threshold))return fail('INVALID')
  return write(viewer,[courseId],async ctx=>{
   if(!active(ctx.courses.get(courseId)))return fail('CLOSED')
   if(await CourseInventory.findOne({where:{CourseId:courseId,nameKey:fields.nameKey},...ctx.locked}))return fail('DUPLICATE')
   const item=await CourseInventory.create({CourseId:courseId,...fields,quantity:0,isActive:true,version:0,safetyStock:threshold},{transaction:ctx.transaction})
   if(quantity>0)await append(ctx,item,'initial',quantity,quantity,reason)
   await audit(ctx,item,'create',null,item.get({plain:true}),reason)
   return ok({id:item.id})
  })
 }
 async function edit(viewer,courseId,itemId,body){
  const expected=integer(body.version),reason=readReason(body.reason),action=body.action
  if(!Number.isInteger(expected)||expected>=MAX||!reason)return fail('INVALID')
  return write(viewer,[courseId],async ctx=>{
   if(!active(ctx.courses.get(courseId)))return fail('CLOSED')
   const item=await CourseInventory.findOne({where:{id:itemId,CourseId:courseId},...ctx.locked})
   if(!item)return fail('NOT_FOUND')
   if(item.version!==expected)return fail('STALE')
   const before=item.get({plain:true})
   if(action==='move'){
    if(!active(item))return fail('INACTIVE')
    const change=movement(item.quantity,body.kind,integer(body.amount))
    if(!change)return fail('INVALID_BALANCE')
    await append(ctx,item,body.kind,change.delta,change.balanceAfter,reason)
   }else if(action==='correct'){
    if(!active(item))return fail('INACTIVE')
    const originalId=id(body.movementId)
    if(!Number.isInteger(originalId))return fail('INVALID')
    const original=await InventoryMovement.findOne({where:{id:originalId,CourseInventoryId:item.id},...ctx.locked})
    if(!original||!['initial','in','out','return','count'].includes(original.kind))return fail('CORRECTION_UNAVAILABLE')
    if(await InventoryMovement.findOne({where:{CorrectsMovementId:original.id},...ctx.locked}))return fail('ALREADY_CORRECTED')
    const change=correction(item.quantity,original)
    if(!change)return fail('INVALID_BALANCE')
    await append(ctx,item,'correction',change.delta,change.balanceAfter,reason,{CorrectsMovementId:original.id})
   }else if(action==='rename'||action==='typo'){
    const fields=metadata(body)
    if(!fields)return fail('INVALID')
    const history=await InventoryMovement.findOne({where:{CourseInventoryId:item.id},...ctx.locked})
    if(history&&action!=='typo')return fail('HISTORY')
    const duplicate=await CourseInventory.findOne({where:{CourseId:courseId,nameKey:fields.nameKey},...ctx.locked})
    if(duplicate&&duplicate.id!==item.id)return fail('DUPLICATE')
    await item.update({...fields,version:expected+1},{transaction:ctx.transaction})
   }else if(action==='safety_stock'){
    if(body.safetyStock===undefined)return fail('INVALID')
    const threshold=safetyStock(body.safetyStock)
    if(Number.isNaN(threshold))return fail('INVALID')
    await item.update({safetyStock:threshold,version:expected+1},{transaction:ctx.transaction})
   }else if(action==='disable'||action==='enable'){
    if(action==='disable'&&item.quantity!==0)return fail('NONZERO')
    await item.update({isActive:action==='enable',version:expected+1},{transaction:ctx.transaction})
   }else if(action==='delete'){
    if(item.quantity!==0||await InventoryMovement.findOne({where:{CourseInventoryId:item.id},...ctx.locked}))return fail('HISTORY')
    await audit(ctx,item,action,before,null,reason)
    await item.destroy({transaction:ctx.transaction})
    return ok({deleted:true})
   }else return fail('INVALID')
   await audit(ctx,item,action,before,item.get({plain:true}),reason)
   return ok({id:item.id})
  })
 }
 async function transferOptions(viewer,courseId,itemId){
  return sequelize.transaction(async transaction=>{
   const s=await scope(viewer,transaction)
   if(!s?.admin)return null
   const course=await Course.findOne({where:{id:courseId,isActive:true},raw:true,transaction})
   const item=await CourseInventory.findOne({where:{id:itemId,CourseId:courseId,isActive:true},raw:true,transaction})
   if(!course||!item||item.version>=MAX)return null
   const allCourses=await Course.findAll({where:{isActive:true},attributes:['id','name','courseNo'],order:[['id','ASC']],raw:true,transaction})
   const byId=new Map(allCourses.filter(c=>c.id!==courseId).map(c=>[c.id,c]))
   const rows=byId.size?await CourseInventory.findAll({where:{CourseId:[...byId.keys()],isActive:true,unit:item.unit},order:[['CourseId','ASC'],['name','ASC']],raw:true,transaction}):[]
   return {course,item,destinations:rows.filter(r=>byId.has(r.CourseId)&&r.unit===item.unit&&r.version<MAX).map(r=>({...r,courseName:byId.get(r.CourseId).name,courseNo:byId.get(r.CourseId).courseNo,value:`${r.CourseId}:${r.id}:${r.version}`}))}
  })
 }
 async function transfer(viewer,courseId,itemId,body){
  const dest=destination(body.destination),version=integer(body.version),amount=integer(body.amount),reason=readReason(body.reason),requestKey=body.requestKey
  if(!dest||dest.courseId===courseId||dest.itemId===itemId||!Number.isInteger(version)||version>=MAX||!Number.isInteger(amount)||amount<1||!reason||!isRequestKey(requestKey))return fail('INVALID')
  const digest=digestOrderedRequest([viewer?.id,courseId,itemId,version,dest.courseId,dest.itemId,dest.version,amount,reason])
  return write(viewer,[courseId,dest.courseId],async ctx=>{
   // 先辨識相同請求，再檢查版本與班級啟用狀態，已成功請求的重送不再扣庫存。
   const previous=await InventoryTransfer.findOne({where:{requestKey},...ctx.locked})
   if(previous)return previous.requestDigest===digest&&previous.actorId===ctx.user.id?ok({id:previous.id,replayed:true}):fail('REQUEST_CONFLICT')
   if(!active(ctx.courses.get(courseId))||!active(ctx.courses.get(dest.courseId)))return fail('CLOSED')
   const expectedCourse=new Map([[itemId,courseId],[dest.itemId,dest.courseId]])
   const items=new Map()
   for(const itemKey of [...expectedCourse.keys()].sort((a,b)=>a-b)){
    const item=await CourseInventory.findOne({where:{id:itemKey,CourseId:expectedCourse.get(itemKey)},...ctx.locked})
    if(!item)return fail('NOT_FOUND')
    if(!active(item))return fail('INACTIVE')
    items.set(itemKey,item)
   }
   const source=items.get(itemId),target=items.get(dest.itemId)
   if(source.version!==version||target.version!==dest.version)return fail('STALE')
   if(source.unit!==target.unit)return fail('UNIT_MISMATCH')
   const balances=transferBalances(source,target,amount)
   if(!balances)return fail('INVALID_BALANCE')
   const fromBefore=source.get({plain:true}),toBefore=target.get({plain:true})
   const row=await InventoryTransfer.create({SourceInventoryId:source.id,DestinationInventoryId:target.id,actorId:ctx.user.id,quantity:amount,reason,requestKey,requestDigest:digest,occurredAt:now()},{transaction:ctx.transaction})
   await append(ctx,source,'transfer_out',-amount,balances.out,reason,{InventoryTransferId:row.id})
   await append(ctx,target,'transfer_in',amount,balances.into,reason,{InventoryTransferId:row.id})
   await audit(ctx,source,'transfer_out',fromBefore,{...source.get({plain:true}),transferId:row.id},reason)
   await audit(ctx,target,'transfer_in',toBefore,{...target.get({plain:true}),transferId:row.id},reason)
   return ok({id:row.id})
  })
 }
 // 只查管理員後台提醒；從即時餘額推導，不存另一份提醒狀態。
 async function reminders(viewer){
  if(!isEffectiveAdmin(viewer))return null
  return sequelize.transaction(async transaction=>{
   const s=await scope(viewer,transaction)
   if(!s?.admin)return null
   const base=`FROM CourseInventories i JOIN Courses c ON c.id=i.CourseId WHERE c.isActive=1 AND i.isActive=1 AND i.safetyStock IS NOT NULL AND i.quantity<=i.safetyStock`
   const [[count]]=await sequelize.query(`SELECT COUNT(*) AS total ${base}`,{transaction})
   const [rows]=await sequelize.query(`SELECT i.id,i.CourseId,i.name,i.unit,i.quantity,i.safetyStock,c.name AS courseName ${base} ORDER BY i.CourseId,i.id LIMIT 20`,{transaction})
   return {total:Number(count.total),rows}
  })
 }
 return {courses,read,create,edit,transferOptions,transfer,reminders}
}
const inventoryService=()=>createInventoryService(require('../models'))
module.exports={createInventoryService,inventoryService}
