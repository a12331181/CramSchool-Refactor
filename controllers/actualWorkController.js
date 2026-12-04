const {isEnabled}=require('../utils/accountLifecycle')
const {validDate,effectivePolicy}=require('../utils/workPolicy')
const {getTaipeiDate}=require('../utils/date')
const STATUS=require('../constants/teacherStatus')
const {intervalProposal,intervalText}=require('../utils/actualWork')
const {sendPageError}=require('../utils/pageError')
function createActualWorkController({Teacher,TeacherWorkPolicy,corrections,today=getTaipeiDate}){
 async function own(req){return isEnabled(req.user)?Teacher.findOne({where:{UserId:req.user.id},attributes:['id','name','status'],raw:true}):null}
 async function list(req,res){
  const teacher=await own(req);if(!teacher)return sendPageError(res,403)
  const last=today(),day=req.query.day??last
  if(!validDate(day)||day>last)return sendPageError(res,400,'請選擇今天或過去的日期。')
  const policies=await TeacherWorkPolicy.findAll({where:{TeacherId:teacher.id},raw:true})
  const teachingOnly=effectivePolicy(policies,day)?.mode==='teaching_only'
  const data=await corrections.list(teacher.id,day,req.user);if(!data)return sendPageError(res,403)
  const pending=data.corrections.some(c=>c.status==='pending')
  res.set('Cache-Control','no-store')
  return res.render('employee/actual-work',{layout:'workspace',teacher,day,last,historyUrl:`/cramschool/teachers/work-clock?day=${day}`,teachingOnly,pending,sameDay:day===last,canSubmit:teachingOnly&&!pending&&(day<last||teacher.status===STATUS.ACTIVE),basis:data.basis,intervals:intervalText(data.analysis.intervals),minutes:data.analysis.complete?Math.floor(data.analysis.durationMs/60000):null,complete:data.analysis.complete})
 }
 async function submit(req,res){
  const teacher=await own(req);if(!teacher)return sendPageError(res,403)
  const b=req.body??{},proposal=validDate(b.day)&&b.day<=today()?intervalProposal(b.intervals,b.day):null
  if(!proposal)return sendPageError(res,400,'請輸入今天或過去的日期及完整、不重疊的實際工作區間。')
  const r=await corrections.submitActualWork({teacherId:teacher.id,day:b.day,actor:{id:req.user.id,sessionVersion:req.user.sessionVersion},basis:b.basis,reason:b.reason,proposal})
  if(!r.ok)return sendPageError(res,r.code==='FORBIDDEN'?403:409,'無法送出：請確認時間已發生、當日工作制度、待審核申請及紀錄版本。')
  req.flash('success_messages','實際工作時間已送出，等待管理員核對。')
  return res.redirect(303,`/employee/actual-work?day=${b.day}`)
 }
 return {list,submit}
}
function controller(){return createActualWorkController({...require('../models'),corrections:require('../services/clockCorrectionService').clockCorrectionService()})}
module.exports={createActualWorkController,list:(req,res)=>controller().list(req,res),submit:(req,res)=>controller().submit(req,res)}
