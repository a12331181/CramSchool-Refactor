const { getTaipeiDate }=require('../utils/date')
const { readPositiveId }=require('../utils/formNumbers')
const { sendPageError }=require('../utils/pageError')
const { isEffectiveAdmin }=require('../utils/accountLifecycle')
function createHrScheduleController({service,today=getTaipeiDate}){
 return async function schedule(req,res){
  if(!isEffectiveAdmin(req.user))return sendPageError(res,403)
  const month=req.query.month??today().slice(0,7),view=req.query.view??'week'
  const day=req.query.day||(month===today().slice(0,7)?today():`${month}-01`)
  const teacherId=req.query.teacherId===undefined||req.query.teacherId===''?null:readPositiveId(req.query.teacherId)
  if(teacherId===null&&req.query.teacherId!==undefined&&req.query.teacherId!=='')return sendPageError(res,400,'教師編號不正確。')
  const data=await service.list(req.user,{month,view,day,teacherId})
  if(!data)return sendPageError(res,400,'請確認月份、日期、教師及檢視方式。')
  res.set('Cache-Control','no-store')
  return res.render('admin/hr/schedule',{...data,month,day,view,teacherId})
 }
}
module.exports={createHrScheduleController,schedule:(req,res)=>createHrScheduleController({service:require('../services/hrScheduleService').hrScheduleService()})(req,res)}
