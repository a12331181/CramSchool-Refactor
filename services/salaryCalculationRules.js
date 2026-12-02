const {getTaipeiDate,getTaipeiMonthRange}=require('../utils/date')
const {latest,active,teachingRate}=require('./salaryAgreementRules')
const MAX=2147483647
const validMoney=n=>Number.isSafeInteger(n)&&n>=0&&n<=MAX
function interval(s){const a=+new Date(s.startAt),b=+new Date(s.endAt);return s.startAt&&s.endAt&&Number.isFinite(a)&&Number.isFinite(b)&&b>a?[a,b]:null}
function hoursAmount(rate,ms){if(!validMoney(rate)||!Number.isSafeInteger(ms)||ms<0)return null;const n=Number((BigInt(rate)*BigInt(ms)+1800000n)/3600000n);return validMoney(n)?n:null}
function union(intervals){const rows=[...intervals].sort((a,b)=>a[0]-b[0]||a[1]-b[1]),out=[];for(const r of rows){const last=out.at(-1);if(last&&r[0]<=last[1])last[1]=Math.max(last[1],r[1]);else out.push([...r])}return out}
function subtract(intervals,excluded){const x=union(excluded);return union(intervals).flatMap(([a,b])=>{const out=[];let cursor=a;for(const [s,e] of x){if(e<=cursor||s>=b)continue;if(s>cursor)out.push([cursor,Math.min(s,b)]);cursor=Math.max(cursor,e);if(cursor>=b)break}if(cursor<b)out.push([cursor,b]);return out})}
function calculateFixed({teacherId,month,agreements,sessions,attendance,lecturers=[]}){
 const range=getTaipeiMonthRange(month);if(!range)throw Error('Invalid month')
 const rows=[],issues=[],a=agreements.filter(r=>r.TeacherId===teacherId),completed=[],seen=new Set();const issue=(code,source)=>issues.push({code,source})
 const add=(key,kind,amount,rate,source)=>{if(!validMoney(amount)){issue('INVALID_AMOUNT',key);return}rows.push({key,kind,amount,rate:rate?.rate??null,agreementId:rate?.id??null,source})}
 if(!a.some(r=>r.effectiveOn<range.nextMonthStart&&active(r)))issue('COMPENSATION_AGREEMENT_UNKNOWN',teacherId)
 const monthly=active(latest(a,'monthly',range.monthStart));const changes=a.filter(r=>r.scope==='monthly'&&r.effectiveOn>range.monthStart&&r.effectiveOn<range.nextMonthStart)
 if(changes.length)issue('MONTHLY_PRORATION_REVIEW',teacherId)
 if(monthly)add(`monthly:${month}`,'monthly',monthly.rate,monthly,{month,requiresEmploymentReview:true})
 for(const s of sessions.filter(s=>s.TeacherId===teacherId)){
  if(s.status!=='completed')continue
  const span=interval(s);if(!span){issue('SESSION_TIME_UNKNOWN',s.id);continue}
  if(span[0]<+range.nextMonthStartAt&&span[1]>+range.monthStartAt)completed.push(span)
  const date=getTaipeiDate(new Date(span[0]));if(date.slice(0,7)!==month)continue
  if(seen.has(s.id)){issue('DUPLICATE_SESSION',s.id);continue}seen.add(s.id)
  const rate=teachingRate(a,s.CourseId,date)
  if(!rate){issue('TEACHING_RATE_UNKNOWN',s.id);continue}
  const source={calendarId:s.id,version:s.version,courseId:s.CourseId,teacherId,startAt:new Date(span[0]).toISOString(),endAt:new Date(span[1]).toISOString(),sessionKind:s.sessionKind}
  if(rate.kind==='monthly'){if(!monthly)issue('MONTHLY_COVERAGE_UNKNOWN',s.id);else add(`session:${s.id}`,'monthly_covered',0,rate,source)}
  else if(rate.kind==='lesson')add(`session:${s.id}`,'lesson',rate.rate,rate,source)
  else if(rate.kind==='teaching_hour')add(`session:${s.id}`,'teaching_hour',hoursAmount(rate.rate,span[1]-span[0]),rate,source)
  else if(rate.kind==='lecturer'){const approval=lecturers.find(l=>l.CalendarId===s.id&&l.TeacherId===teacherId&&l.SalaryAgreementId===rate.id);if(!approval)issue('LECTURER_APPROVAL_REQUIRED',s.id);else add(`session:${s.id}`,'lecturer',rate.rate,rate,{...source,approvalId:approval.id})}
  else if(rate.kind==='revenue_share'&&s.sessionKind==='standalone_makeup')add(`session:${s.id}`,'free_makeup',0,rate,source)
 }
 const requiresAttendance=attendance?.snapshot?.days?.some(d=>d.mode!=='teaching_only')??true
 if(requiresAttendance&&(!attendance?.latest||attendance.stale))issue('ATTENDANCE_REVIEW_REQUIRED',teacherId)
 const workRates=a.filter(r=>r.scope==='work'&&r.effectiveOn<range.nextMonthStart&&active(r))
 if(workRates.length){
  if(!attendance?.latest||attendance.stale||attendance.latest.status!=='reviewed')issue('WORK_INTERVAL_REVIEW_REQUIRED',teacherId)
  else for(const day of attendance.snapshot.days){const rate=active(latest(a,'work',day.day));if(!rate)continue;if(day.issues?.length||day.durationMs===null&&day.state==='paired'){issue('WORK_DAY_REVIEW',day.day);continue}
   if(active(latest(a,'monthly',day.day))){issue('WORK_MONTHLY_OVERLAP_REVIEW',day.day);continue}
   const spans=day.intervals.map(interval);if(spans.some(r=>!r)){issue('WORK_INTERVAL_UNKNOWN',day.day);continue}
   const remaining=subtract(spans,completed),ms=remaining.reduce((n,[a,b])=>n+b-a,0)
   if(ms)add(`work:${day.day}`,'work_hour',hoursAmount(rate.rate,ms),rate,{day:day.day,reviewId:attendance.latest.id,intervals:remaining.map(([a,b])=>[new Date(a).toISOString(),new Date(b).toISOString()]),durationMs:ms})
  }
 }
 const total=rows.reduce((n,r)=>n+r.amount,0);if(!validMoney(total))issue('TOTAL_OVERFLOW',teacherId)
 return {rows,issues,total:validMoney(total)?total:null,requiresAttendance,attendanceBasis:attendance?{id:attendance.latest?.id??null,digest:attendance.sourceDigest??null,stale:Boolean(attendance.stale),status:attendance.reviewStatus??null}:null}
}
module.exports={calculateFixed,subtract,hoursAmount,interval,validMoney}
