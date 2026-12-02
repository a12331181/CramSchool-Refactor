const {salaryAgreementService}=require('../services/salaryAgreementService')
const {sendPageError}=require('../utils/pageError')
const base='/admin/salary'
async function agreements(req,res){const data=await salaryAgreementService().list(req.user);if(!data)return sendPageError(res,403);res.set('Cache-Control','no-store');return res.render('admin/salary/agreements',{...data,layout:'workspace',workspaceTitle:'教師薪資設定',activeNav:'admin-home'})}
async function configure(req,res){const r=await salaryAgreementService().configure(req.user,req.body??{});return r.ok?res.redirect(303,base):sendPageError(res,r.code==='FORBIDDEN'?403:409,'薪資設定未完成，請核對欄位及有效日期。')}
module.exports={agreements,configure}
