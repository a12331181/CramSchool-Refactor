const {payrollStatementService}=require('../services/payrollStatementService')
const {id}=require('../services/expenseRules')
const {randomUUID}=require('node:crypto')
const {payrollLedgerService}=require('../services/payrollLedgerService')
const {payrollFinanceService}=require('../services/payrollFinanceService')
const {getTaipeiDate}=require('../utils/date')
const {previousMonth}=require('../services/payrollStatementRules')
const {sendPageError}=require('../utils/pageError')
const base='/admin/salary/statements',ownBase='/cramschool/teachers/payroll'
const layout={layout:'workspace',workspaceTitle:'教師薪資單',activeNav:'admin-payroll'}
function result(res,r){return r.ok?res.redirect(303,`${base}/${r.id}`):sendPageError(res,r.code==='FORBIDDEN'?403:409,`薪資操作未完成（${r.code}），請重新核對。`)}
async function list(req,res){const data=await payrollStatementService().list(req.user,req.query.month??previousMonth(getTaipeiDate()));if(!data)return sendPageError(res,400);res.set('Cache-Control','no-store');return res.render('admin/salary/statements',{...layout,...data})}
async function refresh(req,res){return result(res,await payrollStatementService().refresh(req.user,req.body??{}))}
async function verify(req,res){return result(res,await payrollStatementService().verify(req.user,id(req.params.id),req.body??{}))}
async function record(req,res){return result(res,await payrollLedgerService().record(req.user,id(req.params.id),req.body??{}))}
async function revoke(req,res){return result(res,await payrollStatementService().revoke(req.user,id(req.params.id),req.body??{}))}
async function renderDetail(req,res,own){const statementId=id(req.params.id);if(!statementId)return sendPageError(res,400);const data=await payrollStatementService().detail(req.user,statementId,own);if(!data)return sendPageError(res,404);const {statement,state}=data,originalBasis=statement.snapshot?.basis,basis=originalBasis?{...originalBasis,rows:originalBasis.rows.map(r=>({...r,sourceDate:r.source?.teachingOn??r.source?.day??r.source?.month??(r.source?.startAt?getTaipeiDate(new Date(r.source.startAt)):'')}))}:null;const labels={payment:'實際發薪',refund:'實際薪資退回',correct:'錯誤登記沖銷',bonus:'獎金',supplement:'補發',adjust:'合法調整'};const events=data.events.map(e=>({...e,label:labels[e.adjustmentKind??e.kind],corrected:state?.corrected?.has(e.id),canCorrect:state?.ok&&['payment','refund'].includes(e.kind)&&!state.corrected.has(e.id),requestKey:randomUUID()}));res.set('Cache-Control','no-store');return res.render('admin/salary/statement',{...layout,...data,events,canPay:!own&&state?.ok,canRevoke:!own&&data.events.length===0&&statement.status==='verified',today:getTaipeiDate(),paymentKey:randomUUID(),refundKey:randomUUID(),adjustKey:randomUUID(),activeNav:own?'own-payroll':'admin-payroll',base:own?ownBase:base,basis,isDraft:statement.status==='draft',isVerified:statement.status==='verified',hasBasis:Boolean(basis),printView:req.query.format==='print',printUrl:`${own?ownBase:base}/${statement.id}?format=print`})}
async function ownList(req,res){const data=await payrollStatementService().ownList(req.user);if(!data)return sendPageError(res,403);res.set('Cache-Control','no-store');return res.render('school/payroll',{...layout,...data,workspaceTitle:'薪資單',activeNav:'own-payroll'})}
async function policies(req,res){const data=await payrollFinanceService().policies(req.user);if(!data)return sendPageError(res,403);res.set('Cache-Control','no-store');return res.render('admin/salary/payday',{...layout,...data})}
async function configurePolicy(req,res){const r=await payrollFinanceService().configure(req.user,req.body??{});return r.ok?res.redirect(303,'/admin/salary/payday'):sendPageError(res,r.code==='FORBIDDEN'?403:409,'發薪日設定未完成，請核對有效月份。')}
module.exports={list,refresh,verify,revoke,record,policies,configurePolicy,detail:(req,res)=>renderDetail(req,res,false),ownDetail:(req,res)=>renderDetail(req,res,true),ownList}
