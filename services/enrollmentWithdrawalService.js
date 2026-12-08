const { Op } = require('sequelize')
const { Calendar, Course, Enrollment, SessionEnrollmentGrant, Attend, MakeupLesson, MakeupAttempt, TuitionLeaveReview, TuitionBill, TuitionBillItem, Payment, TuitionPaymentAllocation, TuitionBillRefund, TuitionBillRefundAllocation } = require('../models')
const { loadSessionGrantRows } = require('./sessionEnrollmentGrantRules')
const { withdrawalSessions } = require('./enrollmentWithdrawalRules')
const { compensationState } = require('./absenceCompensationRules')
const { getIssuedTuitionBillFinancialData } = require('./tuitionBillFinancialService')
const { getTuitionBillPaymentState } = require('./tuitionPaymentStateService')
const { formatTaipeiDateTime } = require('../utils/date')
const { COURSE_TYPES } = require('../constants/courseOptions')
const { currentMemberships } = require('./currentEnrollmentRules')
async function readWithdrawalImpact({student,course,enrollment,periods,now,transaction}) {
  const query={raw:true,transaction,order:[['id','ASC']]}
  const calendars=await Calendar.findAll({...query,where:{CourseId:course.id}})
  const calendarIds=calendars.map(c=>c.id)
  const attends=calendarIds.length?await Attend.findAll({...query,where:{StudentId:student.id,CalendarId:calendarIds}}):[]
  const grants=(await loadSessionGrantRows({SessionEnrollmentGrant,Enrollment},Op,calendarIds,{studentId:student.id,transaction})).sort((a,b)=>a.id-b.id)
  const sessions=withdrawalSessions({calendars,periods,grants,attends,enrollmentId:enrollment.id,now})
  const attendIds=attends.map(a=>a.id)
  const makeups=attendIds.length?await MakeupLesson.findAll({...query,where:{AttendId:attendIds}}):[]
  const attempts=makeups.length?await MakeupAttempt.findAll({...query,where:{MakeupLessonId:makeups.map(m=>m.id)}}):[]
  const reviews=attendIds.length?await TuitionLeaveReview.findAll({...query,where:{AttendId:attendIds}}):[]
  const credits=attendIds.length?await TuitionBillItem.findAll({...query,where:{ActiveLeaveAttendId:attendIds}}):[]
  const targetIds=[...new Set(makeups.map(m=>m.TargetCalendarId).filter(Boolean))]
  const targets=targetIds.length?await Calendar.findAll({...query,where:{id:targetIds}}):[]
  const compensation=[]
  for(const a of attends){
    const makeup=makeups.find(m=>m.AttendId===a.id)
    const review=reviews.filter(r=>r.AttendId===a.id).at(-1)
    const credit=credits.find(c=>c.ActiveLeaveAttendId===a.id)
    if(!['excused','absent'].includes(a.status)&&!makeup&&!review&&!credit)continue
    const state=compensationState(a,{makeup,review,credit})
    const target=targets.find(c=>c.id===makeup?.TargetCalendarId)
    compensation.push({attendId:a.id,source:formatTaipeiDateTime(calendars.find(c=>c.id===a.CalendarId)?.startAt)||'時間待核對',
      label:state.conflict?'補償資料待核對':state.creditReserved?'已有折抵（保留）':makeup?.state==='scheduled'?'已安排補課（保留）':makeup?.state==='completed'?'已完成補課':makeup?.state==='closed'?'已結案':makeup?.state==='pending'?'待安排補課（保留）':'缺課補償待決定',
      target:formatTaipeiDateTime(target?.startAt),makeupVersion:makeup?.version??null,creditId:credit?.id??null,reviewId:review?.id??null,sourceVersion:a.version,targetVersion:target?.version??null})
  }
  // 收款/退款的寫入以帳單列鎖序列化；只讀既有權威財務資料，不新增計價公式。
  const allBills=await TuitionBill.findAll({...query,where:{StudentId:student.id,status:['draft','issued']},lock:transaction.LOCK.UPDATE})
  const billIds=allBills.map(b=>b.id)
  const items=billIds.length?await TuitionBillItem.findAll({...query,where:{TuitionBillId:billIds,CourseId:course.id}}):[]
  const related=allBills.filter(b=>b.SupplementCourseId===course.id||items.some(i=>i.TuitionBillId===b.id))
  const financial=await getIssuedTuitionBillFinancialData(related,transaction)
  // Capture raw rows even when a malformed ledger cannot produce a financial summary.
  // Headers are already locked above, using the same serialization point as financial writers.
  const relatedIds=related.map(b=>b.id)
  const [relatedItems,payments,refunds]=relatedIds.length?await Promise.all([
    TuitionBillItem.findAll({...query,where:{TuitionBillId:relatedIds}}),
    Payment.findAll({...query,where:{TuitionBillId:relatedIds}}),
    TuitionBillRefund.findAll({...query,where:{TuitionBillId:relatedIds}})
  ]):[[],[],[]]
  const paymentRefs=[]
  if(payments.length)paymentRefs.push({PaymentId:payments.map(p=>p.id)})
  if(relatedItems.length)paymentRefs.push({TuitionBillItemId:relatedItems.map(i=>i.id)})
  const allocations=paymentRefs.length?await TuitionPaymentAllocation.findAll({...query,where:{[Op.or]:paymentRefs}}):[]
  const refundRefs=[]
  if(refunds.length)refundRefs.push({TuitionBillRefundId:refunds.map(r=>r.id)})
  if(allocations.length)refundRefs.push({TuitionPaymentAllocationId:allocations.map(a=>a.id)})
  const refundAllocations=refundRefs.length?await TuitionBillRefundAllocation.findAll({...query,where:{[Op.or]:refundRefs}}):[]
  const financialEvidence=[related,relatedItems,payments,refunds,allocations,refundAllocations]
  const bills=related.map(b=>{
    const data=financial.get(b.id),payment=data?.paymentStatus,refund=data?.refundLedger
    const state=b.status==='draft'?'草稿（退選後須重新核對）':({paid:'全額收款',partial:'部分收款',unpaid:'尚未付款',no_payment:'零元帳單',payment_review:'收款待核對'})[getTuitionBillPaymentState(payment)]
    return {id:b.id,number:b.billNo||b.draftNo,month:b.billingMonth,status:b.status,version:b.version,totalAmount:b.totalAmount,state,
      issued:b.status==='issued',paid:payment?.ok?payment.paidAmount:null,remaining:payment?.ok?payment.remainingAmount:null,refunded:refund?.ok?refund.refundedAmount:null,financialReview:b.status==='issued'&&(!payment?.ok||!refund?.ok)}
  })
  const allPeriods=await Enrollment.findAll({...query,where:{StudentId:student.id}})
  const otherCourseIds=[...new Set(allPeriods.filter(p=>p.id!==enrollment.id).map(p=>p.CourseId))]
  const otherCourses=otherCourseIds.length?await Course.findAll({...query,attributes:['id','isActive'],where:{id:otherCourseIds}}):[]
  const activeCourseIds=new Set(otherCourses.filter(c=>c.isActive).map(c=>c.id))
  const lastCourse=!currentMemberships(allPeriods,now).some(p=>p.id!==enrollment.id&&activeCourseIds.has(p.CourseId))
  return {sessions,compensation,bills,lastCourse,monthly:course.type===COURSE_TYPES.MONTHLY,
    evidence:[student.id,student.version,student.status,course.id,course.type,course.price,course.isActive,enrollment.id,periods,allPeriods,otherCourses,sessions,attends,grants,makeups,attempts,reviews,credits,targets.map(t=>[t.id,t.version,t.status,t.startAt,t.endAt]),bills,items,financialEvidence]}
}
module.exports={readWithdrawalImpact}
