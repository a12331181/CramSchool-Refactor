const {payrollStatementService}=require('../services/payrollStatementService')
const {id}=require('../services/expenseRules')
const {getTaipeiDate}=require('../utils/date')
const {previousMonth}=require('../services/payrollStatementRules')
const {sendPageError}=require('../utils/pageError')
const base='/admin/salary/statements',ownBase='/cramschool/teachers/payroll'
const layout={layout:'workspace',workspaceTitle:'教師薪資單',activeNav:'admin-home'}
function result(res,r){return r.ok?res.redirect(303,`${base}/${r.id}`):sendPageError(res,r.code==='FORBIDDEN'?403:409,`薪資操作未完成（${r.code}），請重新核對。`)}
async function list(req,res){const data=await payrollStatementService().list(req.user,req.query.month??previousMonth(getTaipeiDate()));if(!data)return sendPageError(res,400);res.set('Cache-Control','no-store');return res.render('admin/salary/statements',{...layout,...data})}
async function refresh(req,res){return result(res,await payrollStatementService().refresh(req.user,req.body??{}))}
async function verify(req,res){return result(res,await payrollStatementService().verify(req.user,id(req.params.id),req.body??{}))}
async function revoke(req,res){return result(res,await payrollStatementService().revoke(req.user,id(req.params.id),req.body??{}))}
async function renderDetail(req,res,own){const statementId=id(req.params.id);if(!statementId)return sendPageError(res,400);const data=await payrollStatementService().detail(req.user,statementId,own);if(!data)return sendPageError(res,404);const {statement}=data,basis=statement.snapshot?.basis;res.set('Cache-Control','no-store');return res.render('admin/salary/statement',{...layout,...data,activeNav:own?'home':'admin-home',base:own?ownBase:base,basis,isDraft:statement.status==='draft',isVerified:statement.status==='verified',hasBasis:Boolean(basis),printView:req.query.format==='print',printUrl:`${own?ownBase:base}/${statement.id}?format=print`})}
async function ownList(req,res){const data=await payrollStatementService().ownList(req.user);if(!data)return sendPageError(res,403);res.set('Cache-Control','no-store');return res.render('school/payroll',{...layout,...data,activeNav:'home'})}
module.exports={list,refresh,verify,revoke,detail:(req,res)=>renderDetail(req,res,false),ownDetail:(req,res)=>renderDetail(req,res,true),ownList}
