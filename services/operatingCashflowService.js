const {createExpenseService}=require('./expenseService')
const {getTaipeiDate}=require('../utils/date')
const {ledgerState}=require('./expenseLedgerRules')
const {reportRange,dueStatus,groupedEvents,expenseRows,tuitionBalances,generationGaps,cashSummary}=require('./operatingCashflowRules')
const {isEffectiveAdmin}=require('../utils/accountLifecycle')
const {ok,fail}=require('./expenseRules')
function createOperatingCashflowService(db,readTuitionCash,readTuitionFinancial,now=()=>new Date(),payrollService=null){
 const {sequelize,ExpenseObligation,ExpenseEvent,ExpenseTemplate,ExpenseVersion,TuitionBill,Op,Transaction}=db,s=createExpenseService(db,now)
 const snapshot=work=>sequelize.transaction({isolationLevel:Transaction.ISOLATION_LEVELS.REPEATABLE_READ,readOnly:true},work)
 async function report(viewer,m){const today=getTaipeiDate(now()),range=reportRange(m,today);if(!range)return fail('INVALID_MONTH');return snapshot(async transaction=>{
  if(!await s.admin(viewer,transaction))return fail('FORBIDDEN')
  const opts={raw:true,transaction}
  const [obligations,events,templates,versions,bills,tuition]=await Promise.all([ExpenseObligation.findAll(opts),ExpenseEvent.findAll(opts),ExpenseTemplate.findAll(opts),ExpenseVersion.findAll(opts),TuitionBill.findAll({...opts,where:{status:'issued',billingMonth:{[Op.lte]:m}},attributes:['id','status','currency','billingMonth','studentNameSnapshot','totalAmount','issuedAt']}),readTuitionCash(m,transaction)])
  const financial=await readTuitionFinancial(bills,transaction),expense=expenseRows(obligations,events,m,today),receivable=tuitionBalances(bills,financial,m,today),summary=cashSummary(tuition,expense)
  if(!expense.ok||!receivable.ok||!summary.ok)return fail('TOTAL_REVIEW')
  const payroll=payrollService?await payrollService.report(m,transaction):null,completeSummary=payroll?require('./payrollFinanceRules').withPayroll(summary,payroll):summary;if(!completeSummary.ok)return fail('TOTAL_REVIEW')
  return ok({month:m,today,cutoff:range.cutoff,expense,receivable,tuition,payroll,summary:completeSummary,reviewRows:[...(payroll?.reviews??[]),...expense.reviews,...receivable.reviews,...generationGaps(templates,versions,m),...tuition.reviewRows.map(r=>({id:r.id,name:'學費現金流',reason:r.review}))]})
 })}
 async function reminders(viewer){if(!isEffectiveAdmin(viewer))return null;return snapshot(async transaction=>{
  if(!await s.admin(viewer,transaction))return null
  const today=getTaipeiDate(now()),opts={raw:true,transaction},[obligations,templates,versions]=await Promise.all([ExpenseObligation.findAll({...opts,where:{isCancelled:false},order:[['dueOn','ASC'],['id','ASC']]}),ExpenseTemplate.findAll(opts),ExpenseVersion.findAll(opts)])
  const events=obligations.length?await ExpenseEvent.findAll({...opts,where:{ExpenseObligationId:obligations.map(o=>o.id)}}):[],grouped=groupedEvents(events),rows=[],reviews=generationGaps(templates,versions,today.slice(0,7))
  for(const o of obligations){const state=ledgerState(o,grouped.get(o.id)??[],today);if(!state.ok){reviews.push({id:o.id,name:o.name,reason:'支出帳本待核對'});continue}const status=dueStatus(o,state,today);if(status)rows.push({...o,status,remaining:state.remaining,unknown:state.remaining===null})}
  return {rows:rows.slice(0,20),total:rows.length,reviews:reviews.slice(0,20),reviewCount:reviews.length}
 })}
 return {report,reminders}
}
function operatingCashflowService(){const {Op,Transaction}=require('sequelize');return createOperatingCashflowService({...require('../models'),Op,Transaction},require('./tuitionCashflowService').getTuitionCashflow,require('./tuitionBillFinancialService').getIssuedTuitionBillFinancialData,()=>new Date(),require('./payrollFinanceService').payrollFinanceService())}
module.exports={createOperatingCashflowService,operatingCashflowService}
