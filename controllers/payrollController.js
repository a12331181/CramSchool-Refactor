const {payrollStatementService}=require('../services/payrollStatementService')
const {id}=require('../services/expenseRules')
const {randomUUID}=require('node:crypto')
const {payrollLedgerService}=require('../services/payrollLedgerService')
const {payrollFinanceService}=require('../services/payrollFinanceService')
const {getTaipeiDate,formatTaipeiDateTime}=require('../utils/date')
const {isPublished,canPublish,publicationLabel}=require('../services/payrollPublicationRules')
const dates=r=>({...r,verifiedDate:r.verifiedAt?formatTaipeiDateTime(new Date(r.verifiedAt)):null})
const {previousMonth}=require('../services/payrollStatementRules')
const {sendPageError}=require('../utils/pageError')
const base='/admin/salary/statements',ownBase='/cramschool/teachers/payroll'
const layout={layout:'workspace',workspaceTitle:'教師薪資單',activeNav:'admin-payroll'}
function result(res,r){return r.ok?res.redirect(303,`${base}/${r.id}`):sendPageError(res,r.code==='FORBIDDEN'?403:409,`薪資操作未完成（${r.code}），請重新核對。`)}
const filters={all:'全部',missing:'尚未建立',draft:'草稿',pending:'待公布',published:'已公布'}
const category=r=>!r.statement?'missing':r.statement.draft?'draft':r.statement.pending?'pending':r.statement.published?'published':'review'
async function list(req,res){
 const filter=req.query.filter??'all';if(typeof filter!=='string'||!Object.hasOwn(filters,filter))return sendPageError(res,400)
 const data=await payrollStatementService().list(req.user,req.query.month??previousMonth(getTaipeiDate()));if(!data)return sendPageError(res,400)
 const counts=Object.fromEntries(Object.keys(filters).map(k=>[k,k==='all'?data.teachers.length:data.teachers.filter(r=>category(r)===k).length]))
 const teachers=data.teachers.filter(r=>filter==='all'||category(r)===filter).map((r,i)=>({...r,sequence:i+1,statement:r.statement?dates(r.statement):null}))
 res.set('Cache-Control','no-store');return res.render('admin/salary/statements',{...layout,workspaceTitle:'薪資管理',month:data.month,teachers,counts,filters:Object.entries(filters).map(([value,label])=>({value,label,selected:value===filter}))})
}
async function refresh(req,res){return result(res,await payrollStatementService().refresh(req.user,req.body??{}))}
async function verify(req,res){return result(res,await payrollStatementService().verify(req.user,id(req.params.id),req.body??{}))}
async function publish(req,res){return result(res,await payrollStatementService().publish(req.user,id(req.params.id),req.body??{}))}
async function record(req,res){return result(res,await payrollLedgerService().record(req.user,id(req.params.id),req.body??{}))}
async function revoke(req,res){return result(res,await payrollStatementService().revoke(req.user,id(req.params.id),req.body??{}))}
async function renderDetail(req,res,own){const statementId=id(req.params.id);if(!statementId)return sendPageError(res,400);const data=await payrollStatementService().detail(req.user,statementId,own);if(!data)return sendPageError(res,404);const {statement,state}=data,originalBasis=statement.snapshot?.basis,basis=originalBasis?{...originalBasis,rows:originalBasis.rows.map(r=>({...r,sourceDate:r.source?.teachingOn??r.source?.day??r.source?.month??(r.source?.startAt?getTaipeiDate(new Date(r.source.startAt)):'')}))}:null;const labels={payment:'實際發薪',refund:'實際薪資退回',correct:'錯誤登記沖銷',bonus:'獎金',supplement:'補發',adjust:'合法調整'};const events=data.events.map(e=>({...e,label:labels[e.adjustmentKind??e.kind],corrected:state?.corrected?.has(e.id),canCorrect:!own&&isPublished(statement)&&state?.ok&&['payment','refund'].includes(e.kind)&&!state.corrected.has(e.id),requestKey:randomUUID()}));res.set('Cache-Control','no-store');return res.render('admin/salary/statement',{...layout,...data,events,canPay:!own&&isPublished(statement)&&state?.ok,canRevoke:!own&&data.events.length===0&&canPublish(statement),canPublish:!own&&canPublish(statement)&&state?.ok&&data.events.length===0&&statement.ledgerVersion===0,published:isPublished(statement),pendingPublication:canPublish(statement),publicationLabel:publicationLabel(statement),verifiedDate:dates(statement).verifiedDate,employeeHistoryUrl:own?null:`/admin/teachers/${statement.TeacherId}/payroll`,backUrl:own?ownBase:`${base}?month=${statement.salaryMonth}`,today:getTaipeiDate(),paymentKey:randomUUID(),refundKey:randomUUID(),adjustKey:randomUUID(),activeNav:own?'own-payroll':'admin-payroll',base:own?ownBase:base,basis,isDraft:statement.status==='draft',isVerified:statement.status==='verified',hasBasis:Boolean(basis),printView:isPublished(statement)&&req.query.format==='print',printUrl:`${own?ownBase:base}/${statement.id}?format=print`})}
async function ownList(req,res){const data=await payrollStatementService().ownList(req.user);if(!data)return sendPageError(res,403);res.set('Cache-Control','no-store');return res.render('school/payroll',{...layout,...data,statements:data.statements.map(dates),workspaceTitle:'薪資單',activeNav:'own-payroll'})}
async function employeeHistory(req,res){
 const teacherId=id(req.params.teacherId);if(!teacherId)return sendPageError(res,400)
 const data=await payrollStatementService().employeeHistory(req.user,teacherId);if(!data)return sendPageError(res,404)
 res.set('Cache-Control','no-store');return res.render('admin/teachers/payroll',{...data,statements:data.statements.map(dates),layout:'workspace',employeeTab:'payroll'})
}
async function policies(req,res){const data=await payrollFinanceService().policies(req.user);if(!data)return sendPageError(res,403);res.set('Cache-Control','no-store');return res.render('admin/salary/payday',{...layout,...data,workspaceTitle:'發薪日設定'})}
async function configurePolicy(req,res){const r=await payrollFinanceService().configure(req.user,req.body??{});return r.ok?res.redirect(303,'/admin/salary/payday'):sendPageError(res,r.code==='FORBIDDEN'?403:409,'發薪日設定未完成，請核對有效月份。')}
module.exports={list,refresh,verify,publish,revoke,record,employeeHistory,policies,configurePolicy,detail:(req,res)=>renderDetail(req,res,false),ownDetail:(req,res)=>renderDetail(req,res,true),ownList}
