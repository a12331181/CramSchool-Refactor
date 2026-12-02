const {createExpenseService}=require('./expenseService')
const {getTaipeiDate}=require('../utils/date')
const {ok,fail}=require('./expenseRules')
const {eventInput,ledgerState,proposedChange}=require('./expenseLedgerRules')
function createExpenseLedgerService(db,now=()=>new Date()){
 const {sequelize,ExpenseObligation,ExpenseEvent}=db,s=createExpenseService(db,now)
 async function record(viewer,id,body){
  const input=eventInput(body,id,viewer?.id,getTaipeiDate(now()));if(!input)return fail('INVALID')
  return s.write(viewer,async ctx=>{
   const {transaction,locked,user}=ctx,o=await ExpenseObligation.findByPk(id,locked)
   if(!o)return fail('NOT_FOUND')
   const previous=await ExpenseEvent.findOne({where:{requestKey:input.requestKey},...locked})
   if(previous)return previous.ExpenseObligationId===id&&previous.actorId===user.id&&previous.requestDigest===input.requestDigest?ok({id:previous.id,replayed:true}):fail('REQUEST_CONFLICT')
   if(o.version!==input.version)return fail('STALE')
   const events=await ExpenseEvent.findAll({where:{ExpenseObligationId:id},...locked,raw:true,order:[['id','ASC']]})
   const recordedAt=now(),before=o.get({plain:true}),change=proposedChange(before,events,input,getTaipeiDate(recordedAt),recordedAt)
   if(!change.ok)return change
   const {version,...fields}=input
   const event=await ExpenseEvent.create({...fields,ExpenseObligationId:id,actorId:user.id,recordedAt},{transaction})
   await o.update(change.next,{transaction})
   await s.audit(ctx,'ExpenseObligation',id,input.kind,before,{...o.get({plain:true}),eventId:event.id},input.reason)
   return ok({id:event.id})
  })
 }
 async function detail(viewer,id){return sequelize.transaction(async transaction=>{
  if(!await s.admin(viewer,transaction))return null
  const obligation=await ExpenseObligation.findByPk(id,{raw:true,transaction});if(!obligation)return null
  const events=await ExpenseEvent.findAll({where:{ExpenseObligationId:id},raw:true,transaction,order:[['id','ASC']]})
  const state=ledgerState(obligation,events,getTaipeiDate(now()))
  return {obligation,events,state}
 })}
 return {record,detail}
}
function expenseLedgerService(){return createExpenseLedgerService(require('../models'))}
module.exports={createExpenseLedgerService,expenseLedgerService}
