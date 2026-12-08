const { digestOrderedRequest } = require('../utils/writeRequest')
const { readCompensation } = require('./absenceCompensationRules')
const { validResolvedEvidence } = require('./makeupAttemptRules')
const { isStandaloneMakeup } = require('../utils/sessionKind')
const { resolveSessionRoster, loadSessionMakeups } = require('./sessionRosterRules')
const { loadSessionEnrollments } = require('./sessionEnrollmentGrantRules')
const { validSession } = require('../policies/sessionAccess')
const { currentMembership } = require('./currentEnrollmentRules')
const { enrollmentPeriod } = require('./courseSessionEnrollmentRules')

// 完全舊式行事曆不是正式場次；部分缺漏的正式資料須先核對。
function sessionBlocksClosure(row) {
  if (row.status == null && row.startAt == null && row.endAt == null && row.TeacherId == null) return false
  return !validSession(row) || !['completed','cancelled'].includes(row.status)
}
function completedMakeupEvidence(lesson, attempt, source, target) {
  return lesson?.state === 'completed' && validResolvedEvidence(lesson, attempt, source, target)
}
async function checkClosure(models, Op, courseId, transaction, now = new Date()) {
  const {Calendar,Attend,MakeupAttempt,TuitionBill,TuitionBillItem}=models
  const locked={transaction,lock:transaction.LOCK.UPDATE,raw:true}
  const calendars=await Calendar.findAll({...locked,where:{CourseId:courseId}})
  if(calendars.some(row=>sessionBlocksClosure(row)||(row.status==='completed'&&row.endAt>now)))return {ok:false,code:'UNFINISHED_SESSIONS'}
  const byId=new Map(calendars.map(row=>[row.id,row]))
  const ids=[...byId.keys()]
  const records=ids.length?await Attend.findAll({...locked,where:{CalendarId:ids}}):[]
  // 重驗已完成正式課堂；缺卡、歷史選課歧義或重複資格均不可默認完成。
  for (const calendar of calendars.filter(row => row.status === 'completed')) {
    const attends = records.filter(row => row.CalendarId === calendar.id)
    const enrollments = await loadSessionEnrollments(models, Op, calendar, locked)
    const makeups = await loadSessionMakeups(models, calendar.id, Op, transaction)
    const roster = resolveSessionRoster({ enrollments, attends, makeups, startAt: calendar.startAt })
    if (roster.orphanCount || roster.entries.some(row => row.needsReview || (row.formalCandidate &&
        (!row.canMarkFormal || !['present', 'excused', 'absent'].includes(row.attend?.status)))) ||
        (isStandaloneMakeup(calendar) && attends.length)) return { ok: false, code: 'ATTEND_REQUIRES_REVIEW' }
  }
  for(const source of records){
    const state=await readCompensation(models,source,transaction)
    if(byId.get(source.CalendarId)?.status!=='completed'||!['excused','absent'].includes(source.status)){
      if(state.makeupReserved||state.creditReserved)return {ok:false,code:'UNRESOLVED_ABSENCES'}
      continue
    }
    if(state.conflict)return {ok:false,code:'UNRESOLVED_ABSENCES'}
    if(state.makeupReserved){
      if(state.makeup.state!=='completed')return {ok:false,code:'UNRESOLVED_ABSENCES'}
      const attempt=await MakeupAttempt.findOne({...locked,where:{MakeupLessonId:state.makeup.id,activeMarker:1}})
      const target=await Calendar.findByPk(state.makeup.TargetCalendarId,locked)
      if(!completedMakeupEvidence(state.makeup,attempt,source,target))return {ok:false,code:'UNRESOLVED_ABSENCES'}
    }else if(state.creditReserved){
      if(source.status!=='excused')return {ok:false,code:'UNRESOLVED_ABSENCES'}
      if(state.credit){
        const bill=await TuitionBill.findByPk(state.credit.TuitionBillId,locked)
        if(!bill||!['draft','issued'].includes(bill.status))return {ok:false,code:'UNRESOLVED_ABSENCES'}
      }
      // 核准的延後折抵保留，不因關課失效。
    }else if(state.makeup?.state!=='closed')return {ok:false,code:'UNRESOLVED_ABSENCES'}
  }
  const items=await TuitionBillItem.findAll({transaction,raw:true,nest:true,attributes:['TuitionBillId'],where:{CourseId:courseId},include:[{model:TuitionBill,attributes:['id','version'],where:{status:'draft'},required:true}]})
  const supplements=await TuitionBill.findAll({transaction,raw:true,attributes:['id','version'],where:{SupplementCourseId:courseId,status:'draft'}})
  const versions=new Map([...items.map(i=>i.TuitionBill),...supplements].map(b=>[b.id,b.version]))
  const drafts=[...versions].sort((a,b)=>a[0]-b[0])
  return {ok:true,drafts,key:digestOrderedRequest([courseId,drafts])}
}
// Never invent an end date for inconsistent legacy records. Only end a uniquely
// effective active interval; any future or malformed relation requires review.
function planCourseEnrollmentClosure(rows, now) {
  const groups = new Map(), end = []
  for (const row of rows) {
    if (!Number.isSafeInteger(row.StudentId) || row.StudentId < 1 || !Number.isSafeInteger(row.id) || row.id < 1 || enrollmentPeriod(row).invalid) return null
    if (!groups.has(row.StudentId)) groups.set(row.StudentId, [])
    groups.get(row.StudentId).push(row)
  }
  for (const group of groups.values()) {
    const membership = currentMembership(group, now)
    if (membership.state === 'review' || group.some(r => r.status === 'ended' && enrollmentPeriod(r).end.at > now)) return null
    if (membership.state === 'active') end.push(membership.enrollment)
  }
  return end.sort((a,b)=>a.id-b.id)
}
module.exports={sessionBlocksClosure,completedMakeupEvidence,checkClosure,planCourseEnrollmentClosure}
