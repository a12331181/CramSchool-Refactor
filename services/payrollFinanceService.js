const {lockScheduleWrites}=require('../utils/scheduleWriteLock')
const {createExpenseService}=require('./expenseService')
const {getTaipeiDate}=require('../utils/date')
const {policyFields,payrollRows,salaryReminderRows,missingDrafts}=require('./payrollFinanceRules')
const {canPublish}=require('./payrollPublicationRules')
const {previousMonth}=require('./payrollStatementRules')
const {ok,fail}=require('./expenseRules')
const {isEffectiveAdmin}=require('../utils/accountLifecycle')
function createPayrollFinanceService(db,now=()=>new Date()){
 const {sequelize,Teacher,PayrollPaydayPolicy,PayrollStatement,PayrollEvent,SalaryAgreement}=db,s=createExpenseService(db,now)
 async function configure(viewer,body){const f=policyFields(body);if(!f)return fail('INVALID');return s.write(viewer,async ctx=>{const {transaction,locked,user}=ctx;await lockScheduleWrites(sequelize,transaction);if(f.TeacherId!==null&&!await Teacher.findByPk(f.TeacherId,locked))return fail('NOT_FOUND');const prior=await PayrollPaydayPolicy.findOne({where:{scope:f.scope},order:[['effectiveMonth','DESC']],...locked});if(prior&&(f.effectiveMonth<=prior.effectiveMonth||f.effectiveMonth<=getTaipeiDate(now()).slice(0,7)))return fail('VERSION_CONFLICT');const row=await PayrollPaydayPolicy.create({...f,actorId:user.id,recordedAt:now()},{transaction});await s.audit(ctx,'PayrollPaydayPolicy',row.id,'configure',null,row.get({plain:true}),f.reason);return ok({id:row.id})})}
 async function policies(viewer){return sequelize.transaction(async transaction=>{if(!await s.admin(viewer,transaction))return null;const opts={raw:true,transaction};const [teachers,policies]=await Promise.all([Teacher.findAll({...opts,attributes:['id','name']}),PayrollPaydayPolicy.findAll({...opts,order:[['scope','ASC'],['effectiveMonth','DESC']]})]);return {teachers,policies}})}
 async function data(transaction){const opts={raw:true,transaction};const [statements,events,agreements]=await Promise.all([PayrollStatement.findAll(opts),PayrollEvent.findAll(opts),SalaryAgreement.findAll({...opts,attributes:['TeacherId','effectiveOn']})]);return {statements,events,agreements}}
 async function report(m,transaction){const {statements,events,agreements}=await data(transaction);return payrollRows(statements,events,agreements,m,getTaipeiDate(now()))}
 async function reminders(viewer){if(!isEffectiveAdmin(viewer))return null;return sequelize.transaction(async transaction=>{if(!await s.admin(viewer,transaction))return null;const today=getTaipeiDate(now()),{statements,events,agreements}=await data(transaction),policies=await PayrollPaydayPolicy.findAll({transaction,raw:true}),result=salaryReminderRows(statements,events,policies,today);result.reviews.push(...missingDrafts(statements,agreements,previousMonth(today),today));const pending=statements.filter(canPublish).sort((a,b)=>a.salaryMonth.localeCompare(b.salaryMonth)||a.id-b.id);return {rows:result.rows.slice(0,20),total:result.rows.length,reviews:result.reviews.slice(0,20),reviewCount:result.reviews.length,pendingPublication:pending.length,pendingRows:pending.slice(0,20).map(r=>({id:r.id,salaryMonth:r.salaryMonth,name:r.snapshot?.basis?.teacher?.name??`教師 #${r.TeacherId}`}))}})}
 return {configure,policies,report,reminders}
}
function payrollFinanceService(){return createPayrollFinanceService(require('../models'))}
module.exports={createPayrollFinanceService,payrollFinanceService}
