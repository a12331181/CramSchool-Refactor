const {salaryAgreementService}=require('../services/salaryAgreementService')
const {sendPageError}=require('../utils/pageError')
const base='/admin/salary'
async function agreements(req,res){const data=await salaryAgreementService().list(req.user);if(!data)return sendPageError(res,403);res.set('Cache-Control','no-store');return res.render('admin/salary/agreements',{...data,layout:'workspace',workspaceTitle:'教師薪資設定',activeNav:'admin-salary'})}
async function configure(req,res){const r=await salaryAgreementService().configure(req.user,req.body??{});return r.ok?res.redirect(303,base):sendPageError(res,r.code==='FORBIDDEN'?403:409,'薪資設定未完成，請核對欄位及有效日期。')}
const {salaryCalculationService}=require('../services/salaryCalculationService')
const {id}=require('../services/expenseRules')
async function preview(req,res){const data=await salaryCalculationService().preview(req.user,id(req.query.teacherId),req.query.month);if(!data)return sendPageError(res,400);res.set('Cache-Control','no-store');return res.render('admin/salary/preview',{...data,layout:'workspace',workspaceTitle:'薪資試算',activeNav:'admin-salary'})}
async function approveLecturer(req,res){const r=await salaryCalculationService().approveLecturer(req.user,req.body??{});return r.ok?res.redirect(303,base):sendPageError(res,r.code==='FORBIDDEN'?403:409,'講師費核准失敗，請核對課堂及費率。')}
module.exports={agreements,configure,preview,approveLecturer}
