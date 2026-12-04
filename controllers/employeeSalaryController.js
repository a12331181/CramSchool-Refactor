const { readPositiveId }=require('../utils/formNumbers')
const { isEffectiveAdmin }=require('../utils/accountLifecycle')
const { sendPageError }=require('../utils/pageError')
const { presentEmployeeSalary }=require('../services/employeeSalaryPresentation')
const { navigationUrl }=require('../utils/workspaceNavigation')
function createEmployeeSalaryController(service){
 async function list(req,res){
  if(!isEffectiveAdmin(req.user))return sendPageError(res,403)
  const id=readPositiveId(req.params.teacherId)
  if(!id)return sendPageError(res,400)
  const data=await service.forTeacher(req.user,id)
  if(!data)return sendPageError(res,404,'找不到可查閱的員工薪資設定。')
  res.set('Cache-Control','no-store')
  return res.render('admin/teachers/salary',{...presentEmployeeSalary(data),layout:'workspace',employeeTab:'salary'})
 }
 async function configure(req,res){
  if(!isEffectiveAdmin(req.user))return sendPageError(res,403)
  const id=readPositiveId(req.params.teacherId)
  if(!id)return sendPageError(res,400)
  // URL is authoritative; never permit a posted employee identifier to change the target.
  const result=await service.configure(req.user,{...req.body,TeacherId:String(id)})
  if(!result.ok)return sendPageError(res,result.code==='FORBIDDEN'?403:409,'薪資設定未完成，請核對欄位及生效日期。')
  return res.redirect(303,navigationUrl(res.locals?.workspaceNav,`/admin/teachers/${id}/salary`))
 }
 return {list,configure}
}
const controller=()=>createEmployeeSalaryController(require('../services/salaryAgreementService').salaryAgreementService())
module.exports={createEmployeeSalaryController,list:(req,res)=>controller().list(req,res),configure:(req,res)=>controller().configure(req,res)}
