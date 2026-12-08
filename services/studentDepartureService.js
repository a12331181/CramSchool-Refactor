const { Op, Transaction } = require('sequelize')
const models = require('../models')
const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { lockStudentActor } = require('./studentWriteAccess')
const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const STATUS = require('../constants/studentStatus')
const { MAX_VERSION } = require('./studentProfileRules')
const { assertEnrollmentUtc } = require('./courseSessionEnrollmentRules')
const { loadSessionGrantRows } = require('./sessionEnrollmentGrantRules')
const { withdrawalSessions, withdrawalToken, acceptedToken } = require('./enrollmentWithdrawalRules')
const { getIssuedTuitionBillFinancialData, summarizeStudentBillGroup } = require('./tuitionBillFinancialService')
const { getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')
const { categories,choiceLabels,enrollmentPlan,compensationRows,validateDecisions,departureReason } = require('./studentDepartureRules')
const makeupService = require('./makeupService')
class DecisionConflict extends Error {}

async function readImpact(student, transaction, now) {
  const { Enrollment, Course, Calendar, Attend, SessionEnrollmentGrant, MakeupLesson, MakeupAttempt, TuitionLeaveReview, TuitionBillItem, TuitionBill }=models
  const query={transaction,raw:true,order:[['id','ASC']]}
  const lock={...query,lock:transaction.LOCK.UPDATE}
  // Lock financial headers before reading their payments/refunds. All schedule/compensation writers use ScheduleWrites.
  const bills=await TuitionBill.findAll({...lock,where:{StudentId:student.id,status:['draft','issued']}})
  const financial=await getIssuedTuitionBillFinancialData(bills,transaction)
  const summary=summarizeStudentBillGroup(bills,financial)
  const billViews=bills.map(b=>{
    const d=financial.get(b.id), p=d?.paymentStatus, r=d?.refundLedger
    return {id:b.id,number:b.billNo||b.draftNo,month:b.billingMonth,status:b.status,version:b.version,total:b.totalAmount,paid:p?.ok?p.paidAmount:null,remaining:p?.ok?p.remainingAmount:null,refunded:r?.ok?r.refundedAmount:null,review:b.status==='issued'&&(!p?.ok||!r?.ok)}
  })
  const periods=await Enrollment.findAll({...lock,where:{StudentId:student.id}})
  const plan=enrollmentPlan(periods,now)
  const attends=await Attend.findAll({...query,where:{StudentId:student.id}})
  const ids=attends.map(a=>a.id)
  const makeups=ids.length?await MakeupLesson.findAll({...query,where:{AttendId:ids}}):[]
  const attempts=await MakeupAttempt.findAll({...query,where:{StudentId:student.id}})
  const reviews=ids.length?await TuitionLeaveReview.findAll({...query,where:{AttendId:ids}}):[]
  const credits=ids.length?await TuitionBillItem.findAll({...query,where:{ActiveLeaveAttendId:ids}}):[]
  const courseIds=[...new Set(periods.map(p=>p.CourseId))]
  const extraIds=[...new Set([...attends.map(a=>a.CalendarId),...makeups.map(m=>m.TargetCalendarId).filter(Boolean)])]
  const calendars=courseIds.length||extraIds.length?await Calendar.findAll({...query,where:{[Op.or]:[{CourseId:courseIds},{id:extraIds}]}}):[]
  const allCourseIds=[...new Set([...courseIds,...calendars.map(c=>c.CourseId)])]
  const courses=allCourseIds.length?await Course.findAll({...query,attributes:['id','name','isActive','type','price'],where:{id:allCourseIds}}):[]
  const grants=(await loadSessionGrantRows({SessionEnrollmentGrant,Enrollment},Op,calendars.map(c=>c.id),{studentId:student.id,transaction})).sort((a,b)=>a.id-b.id)
  const sessions={past:new Map(),future:new Map(),ongoing:new Map(),pending:new Map(),review:new Map()}
  for(const p of periods){
    const impact=withdrawalSessions({calendars:calendars.filter(c=>c.CourseId===p.CourseId),periods:periods.filter(r=>r.CourseId===p.CourseId),grants,attends,enrollmentId:p.id,now})
    for(const [key,rows] of Object.entries(impact))for(const row of rows)sessions[key].set(row.id,row)
  }
  const sessionViews=Object.fromEntries(Object.entries(sessions).map(([k,v])=>[k,[...v.values()].sort((a,b)=>a.id-b.id)]))
  const decisions=compensationRows({attends,makeups,reviews,credits,calendars,courses,attempts,now})
  const preview={student:{id:student.id,name:student.name,studentNo:student.studentNo,version:student.version},categories,
    activeCourses:plan.end.map(p=>({id:p.id,name:courses.find(c=>c.id===p.CourseId)?.name||`課程 #${p.CourseId}`})),
    reviewCourses:plan.review.map(id=>courses.find(c=>c.id===id)?.name||`課程 #${id}`),
    pendingCount:sessionViews.pending.length, ongoingCount:sessionViews.ongoing.length, futureCount:sessionViews.future.length, reviewCount:sessionViews.review.length,
    compensation:decisions.map(r=>({attendId:r.attendId,courseName:r.courseName,label:r.label,review:r.review,sourceTime:formatTaipeiDateTime(r.source?.startAt)||'時間待核對',targetTime:formatTaipeiDateTime(r.target?.startAt),choices:r.choices.map(value=>({value,label:choiceLabels[value]})),needsDecision:r.choices.length>0,needsReason:r.choices.some(c=>c!=='retain')})),
    bills:billViews.map(b=>({...b,issued:b.status==='issued'})),draftCount:summary.draftCount,issuedCount:summary.issuedCount,remaining:summary.issuedCount===0?0:summary.paymentStatus?.ok?summary.paymentStatus.remainingAmount:null,
    financialReview:summary.issuedCount>0&&(!summary.paymentStatus?.ok||!summary.refunds?.ok)}
  // Include all mutable evidence, but only the digest leaves the service. Never copy personal information into audit.
  const financialEvidence=bills.map(b=>{const d=financial.get(b.id);return [b.id,d?.payments?.slice().sort((a,b)=>a.id-b.id),d?.refundLedger?.rows,d?.paymentStatus]})
  const evidence=['departure',student.id,student.version,student.status,periods,courses,calendars,attends,grants,makeups,attempts,reviews,credits,bills,financialEvidence,sessionViews,decisions.map(r=>[r.attendId,r.label,r.choices])]
  return {preview,plan,decisions,evidence}
}
async function run(studentId,input,identity,write) {
  const {sequelize,User,Student,Enrollment,AuditLog}=models
  try {
    return await sequelize.transaction({isolationLevel:Transaction.ISOLATION_LEVELS.READ_COMMITTED},async transaction=>{
      await lockScheduleWrites(sequelize,transaction)
      const actor=await lockStudentActor(User,transaction,identity)
      if(!isEffectiveAdmin(actor))return {ok:false,reason:'FORBIDDEN'}
      const student=await Student.findByPk(studentId,{transaction,lock:transaction.LOCK.UPDATE})
      if(!student)return {ok:false,reason:'STUDENT_NOT_FOUND'}
      if(student.status!==STATUS.ACTIVE)return {ok:false,reason:'INVALID_STATUS'}
      if(!Number.isInteger(student.version)||student.version<0||student.version>=MAX_VERSION)return {ok:false,reason:'INVALID_VERSION'}
      assertEnrollmentUtc(sequelize)
      const now=new Date()
      const impact=await readImpact(student,transaction,now)
      const {preview,plan,decisions}=impact
      preview.confirmation=withdrawalToken(actor.id,impact.evidence)
      preview.allowed=plan.review.length===0
      if(!write)return {ok:true,preview}
      if(!acceptedToken(input.confirmation,preview.confirmation))return {ok:false,reason:'STALE_PREVIEW',preview}
      if(!preview.allowed)return {ok:false,reason:'ENROLLMENT_REVIEW',preview}
      const reason=departureReason(input.category,input.detail)
      const selection=validateDecisions(decisions,input.decisions,input.decisionReasons)
      if(!reason||input.confirmed!=='1'||!selection)return {ok:false,reason:'CONFIRMATION_REQUIRED',preview}
      for(const {row,choice,reason:decisionReason} of selection){
        if(choice==='retain')continue
        // Use the same validated makeup transition, transaction and audit as the regular makeup workflow.
        const saved=await makeupService.update({attendId:row.attendId,attendVersion:row.attendVersion,version:row.makeupVersion,
          state:choice==='cancel'?'pending':'closed',actorId:actor.id,actorSessionVersion:identity.actorSessionVersion,
          reason:decisionReason,approveUnexcused:row.approveUnexcused},transaction)
        if(saved!==true)throw new DecisionConflict('Makeup decision rejected')
      }
      const changes={status:'ended',endsAt:now,endsOn:getTaipeiDate(now)}
      for(const p of plan.end){
        const [count]=await Enrollment.update(changes,{where:{id:p.id,StudentId:student.id,status:'active'},transaction})
        if(count!==1)throw new DecisionConflict('Enrollment changed')
        await AuditLog.create({actorId:actor.id,entityType:'Student',entityId:student.id,action:'enrollment_end',before:{enrollmentId:p.id,courseId:p.CourseId,status:p.status},after:{enrollmentId:p.id,courseId:p.CourseId,...changes},reason},{transaction})
      }
      const version=student.version
      await student.update({status:STATUS.LEFT,version:version+1},{transaction})
      await AuditLog.create({actorId:actor.id,entityType:'Student',entityId:student.id,action:'departure',before:{status:STATUS.ACTIVE,version},after:{status:STATUS.LEFT,version:version+1,enrollmentIds:plan.end.map(p=>p.id),compensation:selection.map(s=>({attendId:s.row.attendId,choice:s.choice})),pendingCount:preview.pendingCount},reason},{transaction})
      return {ok:true}
    })
  } catch(error){
    if(error instanceof DecisionConflict)return {ok:false,reason:'DECISION_CONFLICT'}
    throw error
  }
}
module.exports={previewDeparture:(id,identity)=>run(id,{},identity,false),departStudent:(id,input,identity)=>run(id,input,identity,true)}
