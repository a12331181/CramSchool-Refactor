const { effectivePolicy } = require('./workPolicy')
const { monthWindow, addDays, validIntervals } = require('./shiftPlan')
const { parseTaipeiDateTime } = require('./date')
const { effectiveDay } = require('./clockCorrection')
const { digestOrderedRequest } = require('./writeRequest')
const { overlaps } = require('./scheduleInterval')
const MINUTE = 60000
const iso = d => new Date(d).toISOString()
function covered(start,end,ranges) {
  let cursor=start
  for (const r of ranges.slice().sort((a,b)=>a.start-b.start)) {
    if(r.start<=cursor&&r.end>cursor) cursor=r.end
    if(cursor>=end)return true
  }
  return false
}
function plannedWork(segments) {
  const result=[]
  for(const s of segments){let from=s.start;for(const b of s.breaks){if(from<b.start)result.push({start:from,end:b.start});from=b.end}if(from<s.end)result.push({start:from,end:s.end})}
  return result
}
function buildMonth({month,today,policies,shifts,events,corrections,leaves,sessions}) {
  const window=monthWindow(month)
  if(!window)throw Error('Invalid work month.')
  const days=[]
  for(let day=window.start;day<=window.end;day=addDays(day,1)){
    const midnight=parseTaipeiDateTime(`${day}T00:00`), next=new Date(+midnight+1440*MINUTE), span={startAt:midnight,endAt:next}
    const raw=events.filter(e=>e.workDate===day), versions=corrections.filter(c=>c.workDate===day)
    const effective=effectiveDay(raw,versions,day), policy=effectivePolicy(policies,day), shift=shifts.find(s=>s.workDate===day)
    const dayLeaves=leaves.filter(l=>overlaps(span,l)), approved=dayLeaves.filter(l=>l.status==='approved'), related=sessions.filter(s=>overlaps(span,s))
    const issues=[],reminders=[]
    const planValid=Boolean(shift&&policy&&shift.TeacherWorkPolicyId===policy.id&&validIntervals(shift.segments))
    const plan=planValid?plannedWork(shift.segments):[]
    const approvedRanges=approved.map(l=>({start:(l.startAt-midnight)/MINUTE,end:(l.endAt-midnight)/MINUTE}))
    const onLeave=plan.length>0&&plan.every(r=>covered(r.start,r.end,approvedRanges))
    let state='not_planned'
    if(day>=today)state='not_closed'
    else{
      if(!policy)issues.push('POLICY_UNKNOWN')
      if(shift&&!planValid)issues.push('SHIFT_UNKNOWN')
      if(policy?.mode==='fixed'&&!planValid)issues.push('SHIFT_UNKNOWN')
      if(versions.some(c=>c.status==='pending'))issues.push('CORRECTION_PENDING')
      if(dayLeaves.some(l=>l.status==='pending'))issues.push('LEAVE_PENDING')
      if(related.some(s=>s.status==='scheduled'&&approved.some(l=>overlaps(s,l))))issues.push('LEAVE_SESSION_CONFLICT')
      if(effective.events.length&&!effective.analysis.complete){state='incomplete';issues.push('CLOCK_INCOMPLETE')}
      else if(effective.analysis.complete){
        state='paired'
        const actual=effective.analysis.intervals.map(r=>({start:(Date.parse(r.startAt)-midnight)/MINUTE,end:(Date.parse(r.endAt)-midnight)/MINUTE}))
        if(!plan.length)reminders.push('UNPLANNED_WORK')
        else if(actual.some(r=>!covered(r.start,r.end,plan)))reminders.push('OUTSIDE_PLANNED_WORK')
        if(approvedRanges.some(l=>actual.some(r=>r.start<l.end&&r.end>l.start)))issues.push('LEAVE_WORK_OVERLAP')
        if(plan.length&&!approved.length){
          if(actual[0].start>plan[0].start+policy.lateTolerance)reminders.push('LATE')
          if(actual.at(-1).end<plan.at(-1).end-policy.earlyTolerance)reminders.push('EARLY')
        }
      }else if(onLeave)state='approved_leave'
      else if(plan.length){state='missing_clock';issues.push('MISSING_CLOCK')}
      else if(!policy||(policy.mode==='fixed'&&!planValid)|| (shift&&!planValid))state='unknown'
      else if(policy.mode==='teaching_only')state='teaching_only'
    }
    days.push({day,mode:policy?.mode??null,policyId:policy?.id??null,shiftId:shift?.id??null,shiftVersion:shift?.version??null,
      segments:shift?.segments??null, state, issues:[...new Set(issues)],reminders,
      durationMs:effective.analysis.complete?effective.analysis.durationMs:null,intervals:effective.analysis.intervals,
      raw:raw.map(e=>({id:e.id,kind:e.kind,occurredAt:iso(e.occurredAt),flags:e.flags??[]})),correctionId:effective.correctionId,
      corrections:versions.map(c=>[c.id,c.status]), leaves:dayLeaves.map(l=>[l.id,l.version,l.status,iso(l.startAt),iso(l.endAt)]),
      sessions:related.map(s=>[s.id,s.version,s.status,iso(s.startAt),iso(s.endAt)])})
  }
  const issueDays=days.filter(d=>d.issues.length).length
  const pairedDurationMs=days.reduce((sum,d)=>sum+(d.durationMs??0),0)
  const snapshot={month,days,issueDays,pairedDurationMs}
  return {snapshot,sourceDigest:digestOrderedRequest([snapshot]),closed:window.end<today}
}
const STATE_LABELS={not_closed:'尚未結束',not_planned:'無預定班次',teaching_only:'僅授課／無一般打卡',unknown:'資料待核對',incomplete:'缺卡或事件異常',paired:'已配對',approved_leave:'預定工作區間已有核准請假',missing_clock:'無完整打卡，待核對'}
const ISSUE_LABELS={POLICY_UNKNOWN:'未確認工作制度',SHIFT_UNKNOWN:'班表缺漏或制度不符',CORRECTION_PENDING:'補登待審核',LEAVE_PENDING:'請假待審核',LEAVE_SESSION_CONFLICT:'核准請假課堂待處理',CLOCK_INCOMPLETE:'打卡順序或配對異常',MISSING_CLOCK:'缺卡待核對',LEAVE_WORK_OVERLAP:'實際工時與請假重疊',UNPLANNED_WORK:'未排班實際工作',OUTSIDE_PLANNED_WORK:'超出預定工作／預定休息',LATE:'晚於預定到班',EARLY:'早於預定離班'}
module.exports={buildMonth,plannedWork,covered,STATE_LABELS,ISSUE_LABELS}
