const { isEffectiveAdmin }=require('../utils/accountLifecycle')
const { validId }=require('../utils/workPolicy')
const { readPositiveId }=require('../utils/formNumbers')
const { formatTaipeiDateTime }=require('../utils/date')
const { sendPageError }=require('../utils/pageError')
const kinds={leave:'請假待審',correction:'補登待審',conflict:'課堂衝突'}
function createHrRequestsController({pending,Teacher}){
 return async function requests(req,res){
  if(!isEffectiveAdmin(req.user))return sendPageError(res,403)
  const kind=req.query.kind??'leave',page=req.query.page===undefined?1:readPositiveId(req.query.page)
  if(typeof kind!=='string'||!Object.hasOwn(kinds,kind)||!Number.isInteger(page)||page<1||page>100000)return sendPageError(res,400,'申請類型或頁碼不正確。')
  const result=await pending.summary(req.user,{details:true,kind,offset:(page-1)*20,limit:20})
  if(!result?.admin)return sendPageError(res,403)
  const total={leave:result.leaves,correction:result.corrections,conflict:result.conflicts}[kind]
  const maxPage=Math.max(1,Math.ceil(total/20))
  if(page>maxPage)return res.redirect(302,`/admin/hr/requests?kind=${kind}&page=${maxPage}`)
  const source={leave:result.leaveRows,correction:result.correctionRows,conflict:result.conflictRows}[kind]??[]
  const ids=[...new Set(source.map(r=>r.TeacherId))]
  const teachers=ids.length?await Teacher.findAll({where:{id:ids},attributes:['id','name','UserId'],raw:true}):[]
  const byId=new Map(teachers.map(t=>[t.id,t]))
  const rows=source.map((r,i)=>({sequence:(page-1)*20+i+1,teacherName:byId.get(r.TeacherId)?.name??'教師待核對',id:r.id,date:kind==='correction'?r.workDate:formatTaipeiDateTime(new Date(r.startAt)),selfBlocked:kind!=='conflict'&&byId.get(r.TeacherId)?.UserId===req.user.id,
   href:kind==='leave'?`/admin/teachers/${r.TeacherId}/work-leaves?requestPage=${page}#leave-${r.id}`:kind==='correction'?`/admin/teachers/${r.TeacherId}/work-clock?day=${r.workDate}&requestPage=${page}#correction-${r.id}`:validId(r.CourseId)?`/admin/courses/${r.CourseId}/calendar`:'/cramschool/timetable'}))
  res.set('Cache-Control','no-store')
  return res.render('admin/hr/requests',{result,rows,kind,label:kinds[kind],total,page,maxPage,prev:page>1?`/admin/hr/requests?kind=${kind}&page=${page-1}`:null,next:page<maxPage?`/admin/hr/requests?kind=${kind}&page=${page+1}`:null,filters:Object.entries(kinds).map(([value,label])=>({value,label,active:value===kind})),conflict:kind==='conflict'})
 }
}
module.exports={createHrRequestsController,requests:(req,res)=>createHrRequestsController({pending:require('../services/workforcePendingService').workforcePendingService(),Teacher:require('../models').Teacher})(req,res)}
