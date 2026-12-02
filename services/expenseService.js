const {isEffectiveAdmin}=require('../utils/accountLifecycle')
const {runWriteTransaction}=require('../utils/writeTransaction')
const {getTaipeiDate}=require('../utils/date')
const {ok,fail,versionFields,onceFields,month}=require('./expenseRules')
const {ledgerState}=require('./expenseLedgerRules')
const {groupedEvents,dueStatus}=require('./operatingCashflowRules')
function createExpenseService(db,now=()=>new Date()){
 const {sequelize,User,ExpenseTemplate,ExpenseVersion,ExpenseObligation,ExpenseEvent,AuditLog}=db
 async function admin(viewer,transaction,locked={}){
  if(!isEffectiveAdmin(viewer)||!Number.isInteger(viewer.sessionVersion)||viewer.sessionVersion<1)return null
  const user=await User.findByPk(viewer.id,{transaction,...locked})
  return isEffectiveAdmin(user)&&user.sessionVersion===viewer.sessionVersion?user:null
 }
 async function write(viewer,work){return runWriteTransaction(sequelize,{},async transaction=>{
  const locked={transaction,lock:transaction.LOCK.UPDATE},user=await admin(viewer,transaction,locked)
  return user?work({transaction,locked,user}):fail('FORBIDDEN')
 })}
 async function audit(ctx,type,entityId,action,before,after,reason){await AuditLog.create({actorId:ctx.user.id,entityType:type,entityId,action,before,after,reason},{transaction:ctx.transaction})}
 async function configure(viewer,templateId,body){const f=versionFields(body);if(!f)return fail('INVALID');return write(viewer,async ctx=>{
  const {transaction,locked,user}=ctx
  let template=templateId===null?null:await ExpenseTemplate.findByPk(templateId,locked)
  if(templateId!==null&&!template)return fail('NOT_FOUND')
  if(template){const latest=await ExpenseVersion.findOne({where:{ExpenseTemplateId:template.id},order:[['effectiveMonth','DESC']],...locked});if(!latest||f.effectiveMonth<=latest.effectiveMonth||f.effectiveMonth<=getTaipeiDate(now()).slice(0,7)||template.generatedThrough&&f.effectiveMonth<=template.generatedThrough)return fail('VERSION_CONFLICT')}
  else template=await ExpenseTemplate.create({generatedThrough:null},{transaction})
  const v=await ExpenseVersion.create({...f,ExpenseTemplateId:template.id,actorId:user.id,recordedAt:now()},{transaction})
  await audit(ctx,'ExpenseTemplate',template.id,'configure',null,v.get({plain:true}),f.reason)
  return ok({id:template.id})
 })}
 async function createOnce(viewer,body){const f=onceFields(body);if(!f)return fail('INVALID');return write(viewer,async ctx=>{
  const {reason,...fields}=f
  const row=await ExpenseObligation.create({...fields,initialAmount:fields.amount,ExpenseTemplateId:null,ExpenseVersionId:null,version:0,isCancelled:false,createdAt:now()},{transaction:ctx.transaction})
  await audit(ctx,'ExpenseObligation',row.id,'create',null,row.get({plain:true}),reason)
  return ok({id:row.id})
 })}
 async function list(viewer,m){if(!month(m))return null;return sequelize.transaction(async transaction=>{
  if(!await admin(viewer,transaction))return null
  const [templates,versions,obligations]=await Promise.all([ExpenseTemplate.findAll({raw:true,transaction,order:[['id','ASC']]}),ExpenseVersion.findAll({raw:true,transaction,order:[['effectiveMonth','DESC']]}),ExpenseObligation.findAll({where:{billingMonth:m},raw:true,transaction,order:[['dueOn','ASC'],['id','ASC']]})]);const events=obligations.length?await ExpenseEvent.findAll({where:{ExpenseObligationId:obligations.map(o=>o.id)},raw:true,transaction}):[],grouped=groupedEvents(events),today=getTaipeiDate(now())
  return {templates:templates.map(t=>({...t,versions:versions.filter(v=>v.ExpenseTemplateId===t.id).map(v=>({...v,unknown:v.amount===null}))})),obligations:obligations.map(o=>{const state=ledgerState(o,grouped.get(o.id)??[],today);return {...o,unknown:o.amount===null,remaining:!state.ok?'待核對':state.remaining??'未知',net:state.ok?state.net:'待核對',statusLabel:!state.ok?'待核對':state.cancelled?'已取消':state.amount===null?'金額待確認':state.amount===0?'零元免付':state.remaining===0?'已付清':state.net>0?'部分付款':'待付款',reminder:dueStatus(o,state,today)}}),month:m}
 })}
 return {configure,createOnce,list,admin,write,audit}
}
function expenseService(){return createExpenseService(require('../models'))}
module.exports={createExpenseService,expenseService}
