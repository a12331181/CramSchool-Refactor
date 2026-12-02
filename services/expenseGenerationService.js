const {runWriteTransaction}=require('../utils/writeTransaction')
const {getTaipeiDate,getTaipeiMonthRange}=require('../utils/date')
const {effectiveVersion,dueOn,month,ok,fail}=require('./expenseRules')
const nextMonth=m=>getTaipeiMonthRange(m)?.nextMonthStart.slice(0,7)
// One bounded batch per template, atomically advance even over disabled months.
function planMonths(versions,generatedThrough,horizon,limit=120){
 if(!month(horizon)||!versions.length||!Number.isInteger(limit)||limit<1||limit>120)return null
 const first=versions.map(v=>v.effectiveMonth).sort()[0]
 if(!month(first)||generatedThrough!==null&&!month(generatedThrough))return null
 let cursor=generatedThrough?nextMonth(generatedThrough):first,last=generatedThrough
 const rows=[]
 for(let n=0;n<limit&&cursor<=horizon;n++,cursor=nextMonth(cursor)){
  const v=effectiveVersion(versions,cursor)
  if(!v)return null
  if(v.isActive===true||v.isActive===1){const due=dueOn(cursor,v.dueDay);if(!due)return null;rows.push({ExpenseTemplateId:v.ExpenseTemplateId,ExpenseVersionId:v.id,billingMonth:cursor,name:v.name,initialAmount:v.amount,amount:v.amount,dueOn:due,leadDays:v.leadDays,version:0,isCancelled:false})}
  last=cursor
 }
 return {rows,generatedThrough:last}
}
function createExpenseGenerationService(db,now=()=>new Date()){
 const {sequelize,ExpenseTemplate,ExpenseVersion,ExpenseObligation}=db
 async function generate(templateId,horizon=getTaipeiDate(now()).slice(0,7)){
  if(!month(horizon)||horizon>getTaipeiDate(now()).slice(0,7))return fail('INVALID_MONTH')
  return runWriteTransaction(sequelize,{},async transaction=>{
   const locked={transaction,lock:transaction.LOCK.UPDATE},template=await ExpenseTemplate.findByPk(templateId,locked)
   if(!template)return fail('NOT_FOUND')
   const versions=await ExpenseVersion.findAll({where:{ExpenseTemplateId:templateId},...locked,raw:true})
   const plan=planMonths(versions,template.generatedThrough,horizon)
   if(!plan)return fail('INVALID_CONFIGURATION')
   let created=0
   for(const row of plan.rows){const existing=await ExpenseObligation.findOne({where:{ExpenseTemplateId:templateId,billingMonth:row.billingMonth},...locked});if(existing){if(existing.ExpenseVersionId!==row.ExpenseVersionId)return fail('GENERATION_CONFLICT');continue}await ExpenseObligation.create({...row,createdAt:now()},{transaction});created++}
   if(plan.generatedThrough!==template.generatedThrough)await template.update({generatedThrough:plan.generatedThrough},{transaction})
   return ok({created,generatedThrough:plan.generatedThrough})
  })
 }
 async function run({signal}={}){
  const templates=await ExpenseTemplate.findAll({attributes:['id'],raw:true,order:[['id','ASC']]});let failed=false
  const horizon=getTaipeiDate(now()).slice(0,7)
  for(const t of templates){if(signal?.aborted)break;try{if(!(await generate(t.id,horizon)).ok)failed=true}catch{failed=true}}
  if(failed)throw Error('Expense generation requires review.')
 }
 return {generate,run}
}
function expenseGenerationService(){return createExpenseGenerationService(require('../models'))}
module.exports={planMonths,createExpenseGenerationService,expenseGenerationService}
