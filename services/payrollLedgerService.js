const {createExpenseService}=require('./expenseService')
const {getTaipeiDate}=require('../utils/date')
const {ok,fail}=require('./expenseRules')
const {isPublished}=require('./payrollPublicationRules')
const {payrollEventInput,proposePayrollEvent}=require('./payrollLedgerRules')
function createPayrollLedgerService(db,now=()=>new Date()){
 const {PayrollStatement,PayrollEvent}=db,s=createExpenseService(db,now)
 async function record(viewer,id,body){const input=payrollEventInput(body,id,viewer?.id,getTaipeiDate(now()));if(!id||!input)return fail('INVALID');return s.write(viewer,async ctx=>{
  const {transaction,locked,user}=ctx,row=await PayrollStatement.findByPk(id,locked);if(!row||row.status!=='verified')return fail('NOT_VERIFIED')
  if(!isPublished(row))return fail('NOT_PUBLISHED')
  const old=await PayrollEvent.findOne({where:{requestKey:input.requestKey},...locked});if(old)return old.PayrollStatementId===id&&old.actorId===user.id&&old.requestDigest===input.requestDigest?ok({id:row.id,eventId:old.id,replayed:true}):fail('REQUEST_CONFLICT')
  const events=await PayrollEvent.findAll({where:{PayrollStatementId:id},...locked,raw:true,order:[['id','ASC']]}),time=now(),before=row.get({plain:true}),change=proposePayrollEvent(before,events,input,getTaipeiDate(time),time);if(!change.ok)return change
  const {version,...entry}=change.entry,event=await PayrollEvent.create({...entry,PayrollStatementId:id,actorId:user.id,recordedAt:time},{transaction});await row.update(change.next,{transaction});await s.audit(ctx,'PayrollStatement',id,entry.adjustmentKind??entry.kind,{currentAmount:before.currentAmount,ledgerVersion:before.ledgerVersion},{...change.next,eventId:event.id},entry.reason);return ok({id,eventId:event.id})
 })}
 return {record}
}
function payrollLedgerService(){return createPayrollLedgerService(require('../models'))}
module.exports={createPayrollLedgerService,payrollLedgerService}
