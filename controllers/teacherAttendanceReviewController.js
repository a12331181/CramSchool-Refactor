const {Teacher}=require('../models')
const {teacherAttendanceReviewService}=require('../services/teacherAttendanceReviewService')
const {readPositiveId,readNonNegativeInt32}=require('../utils/formNumbers')
const {getTaipeiDate,formatTaipeiDateTime}=require('../utils/date')
const {sendPageError}=require('../utils/pageError')
const {displayDay,validIntervals}=require('../utils/shiftPlan')
const {STATE_LABELS,ISSUE_LABELS}=require('../utils/monthlyTeacherAttendance')
const service=teacherAttendanceReviewService()
const { workforcePendingService } = require('../services/workforcePendingService')
const monthOf=req=>req.query.month??getTaipeiDate().slice(0,7)
const statusLabels={unreviewed:'尚未核對',stale:'資料異動，待重新核對',reviewed:'已核對',reviewed_with_issues:'已留核對紀錄，仍有待處理異常'}
const minutes=ms=>ms===null?'—':String(Math.floor(ms/60000))
const time=value=>formatTaipeiDateTime(new Date(value))
const intervalText=rows=>rows.map(r=>`${time(r.startAt)} ～ ${time(r.endAt)}`).join('；')
const base=(id,admin)=>admin?`/admin/teachers/${id}/work-attendance`:'/cramschool/teachers/work-attendance'
async function teacherId(req,admin){return admin?readPositiveId(req.params.teacherId):(await Teacher.findOne({where:{UserId:req.user.id},attributes:['id'],raw:true}))?.id}
async function list(req,res,admin,csv=false){
  const id=await teacherId(req,admin),month=monthOf(req),data=await service.list(id,month,req.user)
  if(!data)return sendPageError(res,404,'找不到可查閱的出勤月份。')
  const rows=data.snapshot.days.map(d=>({...d,label:STATE_LABELS[d.state],planned:validIntervals(d.segments)?displayDay(d.segments)||'無預定班次':'未設定或待核對',actual:intervalText(d.intervals),minutes:minutes(d.durationMs),issueText:d.issues.map(i=>ISSUE_LABELS[i]).join('；'),reminderText:d.reminders.map(i=>ISSUE_LABELS[i]).join('；')}))
  if(csv){
    // 固定欄位與後端生成的日期／數值，不輸出個資、自由文字或請假原因。
    const cell=v=>'"'+String(v??'').replaceAll('"','""')+'"'
    const body=[['日期','狀態','預定班次','已配對分鐘（無資料留白）','有效實際區間（台北）','待核對','提醒'],...rows.map(d=>[d.day,d.label,d.planned,d.durationMs===null?'':d.minutes,d.actual,d.issueText,d.reminderText])].map(r=>r.map(cell).join(',')).join('\r\n')
    res.set('Content-Disposition',`attachment; filename="teacher-attendance-${month}.csv"`)
    return res.type('text/csv').send('\uFEFF'+body)
  }
  return res.render('teachers/work-attendance',{employeeTab:'attendance',...data,rows,admin,month,base:base(id,admin),workspaceTitle:'每月出勤核對',activeNav:admin?'admin-teachers':'work-attendance',reviewLabel:statusLabels[data.reviewStatus],totalMinutes:minutes(data.snapshot.pairedDurationMs),canReview:admin&&data.closed&&(!data.latest||data.stale),expectedId:data.latest?.id??0,
    historyRows:data.history.map(r=>({id:r.id,revision:r.revision,label:statusLabels[r.status],reason:r.reason,reviewedAt:time(r.reviewedAt),issueDays:r.snapshot.issueDays,minutes:minutes(r.snapshot.pairedDurationMs)}))})
}
async function overview(req,res){
  const month=monthOf(req),rows=await service.overview(month,req.user)
  if(!rows)return sendPageError(res,400,'月份或權限不正確。')
  const pending=await workforcePendingService().summary(req.user,{details:true})
  const names=new Map(rows.map(r=>[r.id,r.name]))
  const withTeacher=r=>({...r,teacherName:names.get(r.TeacherId)??'教師待核對'})
  return res.render('teachers/work-attendance-overview',{month,pending,correctionRows:pending.correctionRows.map(withTeacher),leaveRows:pending.leaveRows.map(r=>({...withTeacher(r),startText:time(r.startAt)})),conflictRows:pending.conflictRows.map(r=>({...withTeacher(r),startText:time(r.startAt)})),rows:rows.map(r=>({...r,label:statusLabels[r.reviewStatus],minutes:minutes(r.pairedDurationMs)})),workspaceTitle:'全校教師出勤核對',activeNav:'admin-attendance-review'})
}
async function review(req,res){
  const b=req.body??{},id=readPositiveId(req.params.teacherId),result=await service.review({teacherId:id,month:b.month,actor:{id:req.user.id,sessionVersion:req.user.sessionVersion},basis:b.basis,expectedId:readNonNegativeInt32(b.expectedId),reason:b.reason})
  if(!result.ok)return sendPageError(res,result.code==='FORBIDDEN'?403:409,'核對失敗：月份尚未結束、資料已異動或原因不正確。')
  req.flash('success_messages',result.status==='reviewed_with_issues'?'已保存核對快照，仍有待處理異常；不作為核薪通過。':'已保存核對快照，不會自動核薪或扣薪。')
  return res.redirect(303,`${base(id,true)}?month=${b.month}`)
}
module.exports={ownList:(req,res)=>list(req,res,false),adminList:(req,res)=>list(req,res,true),ownCsv:(req,res)=>list(req,res,false,true),adminCsv:(req,res)=>list(req,res,true,true),overview,review}
