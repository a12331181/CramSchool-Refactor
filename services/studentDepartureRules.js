const { currentMembership } = require('./currentEnrollmentRules')
const { enrollmentPeriod } = require('./courseSessionEnrollmentRules')
const { compensationState } = require('./absenceCompensationRules')
const { isMakeupSource } = require('./makeupEligibility')
const { validSession } = require('../policies/sessionAccess')
const { isStandaloneMakeup } = require('../utils/sessionKind')
const { readReason } = require('../utils/accountLifecycle')

const categories = Object.freeze(['家庭因素','時間安排','學習規劃','搬遷','其他'])
const choiceLabels = Object.freeze({retain:'保留資格及現有安排',cancel:'取消安排，保留補課資格',close:'合法結案（不代表已完成補課）'})
function enrollmentPlan(periods, now) {
  const groups = new Map()
  for (const row of periods) {
    if (!groups.has(row.CourseId)) groups.set(row.CourseId, [])
    groups.get(row.CourseId).push(row)
  }
  const end = [], review = []
  for (const [courseId, rows] of groups) {
    const result = currentMembership(rows, now)
    // 不覆寫有歧義或尚未開始的選課；已結束但未來仍生效的紀錄亦須核對。
    if (result.state === 'review' || rows.some(row => row.status === 'ended' && enrollmentPeriod(row).end.at > now)) review.push(courseId)
    else if (result.state === 'active') end.push(result.enrollment)
  }
  return {end, review}
}
function compensationRows({attends,makeups,reviews,credits,calendars,courses,attempts,now}) {
  const rows = []
  for (const attend of attends) {
    const makeup = makeups.find(m=>m.AttendId===attend.id)
    const review = reviews.filter(r=>r.AttendId===attend.id).at(-1)
    const credit = credits.find(c=>c.ActiveLeaveAttendId===attend.id)
    if (!makeup && !credit && !review && !['excused','absent'].includes(attend.status)) continue
    const source = calendars.find(c=>c.id===attend.CalendarId)
    const target = calendars.find(c=>c.id===makeup?.TargetCalendarId)
    const sourceCourse = courses.find(c=>c.id===source?.CourseId)
    const state = compensationState(attend,{makeup,review,credit})
    const validSource = validSession(source) && !isStandaloneMakeup(source) && ['scheduled','completed'].includes(source.status) && source.endAt<=now
    const canChange = validSource && Number(sourceCourse?.isActive)===1 && Number.isSafeInteger(attend.version) && attend.version>=0 && attend.version<2147483647 && (!makeup || (Number.isSafeInteger(makeup.version) && makeup.version>=0 && makeup.version<2147483647))
    const validTarget = validSession(target) && (target.status==='cancelled' || (target.status==='scheduled' && target.startAt>now))
    const activeAttempts = attempts.filter(a=>a.MakeupLessonId===makeup?.id && Number(a.activeMarker)===1)
    const canCancel = canChange && validTarget && activeAttempts.length<=1 && !activeAttempts.some(a=>a.attendanceStatus)
    const choices = []
    let label
    if (state.conflict) label='補償衝突，保留並待人工核對'
    else if (state.creditReserved) label='已有折抵，保留'
    else if (makeup?.state==='completed') label='已完成補課，保留歷史'
    else if (makeup?.state==='closed') label='已結案，保留歷史'
    else if (makeup && !['pending','scheduled'].includes(makeup.state)) label='異常補課狀態，保留並待核對'
    else if (makeup?.state==='scheduled') {
      label=canCancel?'已安排補課':'已安排補課（場次已開始或資料待核對，僅保留）'
      choices.push('retain')
      if (canCancel && isMakeupSource({...makeup,Attend:attend})) choices.push('cancel','close')
    } else if (makeup?.state==='pending') {
      label='待安排補課';choices.push('retain')
      if (canChange && isMakeupSource({...makeup,Attend:attend})) choices.push('close')
    } else if (attend.status==='excused') {
      label='缺課補償待決定';choices.push('retain')
      if (canChange) choices.push('close')
    } else label='未核准曠課補償或其他紀錄，保留待核對'
    // 衝突與異常保留，不在離校流程自動修復或刪除；也不得默默略過未完成補課。
    if (!choices.length && ['pending','scheduled'].includes(makeup?.state)) choices.push('retain')
    rows.push({attendId:attend.id,attendVersion:attend.version,makeupVersion:makeup?.version??0,makeupId:makeup?.id??null,
      source, target, courseName:sourceCourse?.name??'課程待核對', approveUnexcused: makeup?.unexcusedApproved===true||makeup?.unexcusedApproved===1,
      label,choices,review:state.conflict||!validSource||Boolean(makeup&&!['pending','scheduled','closed','completed'].includes(makeup.state))})
  }
  return rows
}
function validateDecisions(rows, raw, rawReasons) {
  const required=rows.filter(r=>r.choices.length)
  const selections=raw??{}, reasons=rawReasons??{}
  if (typeof selections!=='object'||Array.isArray(selections)||typeof reasons!=='object'||Array.isArray(reasons)) return null
  if (Object.keys(selections).length!==required.length || Object.keys(reasons).some(k=>!required.some(r=>String(r.attendId)===k))) return null
  const result=[]
  for (const row of required) {
    const key=String(row.attendId)
    if (!Object.hasOwn(selections,key)||!row.choices.includes(selections[key])) return null
    const choice=selections[key], reason=choice==='retain'?null:readReason(reasons[key])
    if (choice!=='retain'&&!reason) return null
    result.push({row,choice,reason})
  }
  return result
}
function departureReason(category, detail) {
  if (!categories.includes(category)|| (detail!==undefined&&typeof detail!=='string')) return null
  const extra=(detail??'').trim()
  if (category==='其他'&&!extra) return null
  return readReason(extra?`${category}：${extra}`:category)
}
module.exports={categories,choiceLabels,enrollmentPlan,compensationRows,validateDecisions,departureReason}
