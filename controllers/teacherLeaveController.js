const {Teacher}=require('../models')
const {requestPage,requestReturn}=require('../utils/hrRequestReturn')
const {teacherLeaveService}=require('../services/teacherLeaveService')
const {readPositiveId,readNonNegativeInt32}=require('../utils/formNumbers')
const {sendPageError}=require('../utils/pageError')
const {formatTaipeiDateTime}=require('../utils/date')
const service=teacherLeaveService()
const actor=req=>({id:req.user.id,sessionVersion:req.user.sessionVersion})
const base=(id,admin)=>admin?`/admin/teachers/${id}/work-leaves`:'/cramschool/teachers/work-leaves'
async function teacherId(req,admin){return admin?readPositiveId(req.params.teacherId):(await Teacher.findOne({where:{UserId:req.user.id},attributes:['id'],raw:true}))?.id}
async function list(req,res,admin){
  const id=await teacherId(req,admin),data=await service.list(id,req.user)
  if(!data)return sendPageError(res,404,'找不到可查閱的教師請假資料。')
  const time=d=>formatTaipeiDateTime(new Date(d))
  const page=admin?requestPage(req.query.requestPage):null
  return res.render('teachers/work-leaves',{requestPage:page,requestReturn:requestReturn('leave',String(page))??'/admin/hr/requests?kind=leave',employeeTab:'leave',...data,admin,canAdminReview:admin&&!data.isOwner,selfReviewBlocked:admin&&data.isOwner,base:base(id,admin),workspaceTitle:'教師請假',activeNav:admin?'admin-teachers':'work-leaves',
    activeTypes:data.types.filter(t=>t.isActive),requests:data.requests.map(r=>({...r,startText:time(r.startAt),endText:time(r.endAt),pending:r.status==='pending',approved:r.status==='approved'})),conflicts:data.conflicts.map(r=>({...r,startText:time(r.startAt),endText:time(r.endAt)}))})
}
async function change(req,res,admin,operation){
  const id=await teacherId(req,admin),b=req.body??{},a=actor(req)
  if(!id)return sendPageError(res,403,'目前帳號沒有教師身分。')
  let result
  if(operation==='type'){
    if(!admin)return sendPageError(res,403)
    const typeId=b.typeId===undefined?null:readPositiveId(b.typeId)
    if(b.typeId!==undefined&&!typeId)return sendPageError(res,400,'假別不正確。')
    result=await service.typeChange({actor:a,id:typeId,name:b.name,version:readNonNegativeInt32(b.version),active:b.active==='1'?true:b.active==='0'?false:null,reason:b.reason})
  }else if(operation==='review')result=await service.review({teacherId:id,actor:a,id:readPositiveId(b.leaveId),version:readNonNegativeInt32(b.version),decision:b.decision,reason:b.reason})
  else result=await service.submit({teacherId:id,actor:a,typeId:readPositiveId(b.typeId),start:b.startAt,end:b.endAt,reason:b.reason})
  if(!result.ok)return sendPageError(res,['FORBIDDEN','SELF_REVIEW'].includes(result.code)?403:409,result.code==='SELF_REVIEW'?'不可自行審核本人請假。':result.code==='COMPLETED_CONFLICT'?'與已完成課堂衝突，須核對實際授課事實，不可直接核准。':'無法保存：請核對時間、假別、重疊、版本與原因。')
  req.flash('success_messages','已保存教師請假操作及稽核紀錄。')
  return res.redirect(303,(admin&&operation==='review'&&requestReturn('leave',b.requestPage))||base(id,admin))
}
module.exports={ownList:(req,res)=>list(req,res,false),adminList:(req,res)=>list(req,res,true),ownSubmit:(req,res)=>change(req,res,false,'submit'),adminSubmit:(req,res)=>change(req,res,true,'submit'),review:(req,res)=>change(req,res,true,'review'),typeChange:(req,res)=>change(req,res,true,'type')}
