const {getTaipeiDate,isTaipeiDateKey}=require('../utils/date')
const {teachingRate}=require('./salaryAgreementRules')
const {interval,validMoney}=require('./salaryCalculationRules')
const isId=n=>Number.isSafeInteger(n)&&n>0
function roundedShare(amount,rate){if(!validMoney(amount)||!Number.isInteger(rate)||rate<0||rate>10000)return null;return Number((BigInt(amount)*BigInt(rate)+5000n)/10000n)}
function recognizeRevenue({allocation,sessions,agreements,today}){
 const bySession=new Map(sessions.map(s=>[s.id,s])),byTeacher=new Map(),rows=[],issues=[...allocation.issues]
 for(const rate of agreements){if(!byTeacher.has(rate.TeacherId))byTeacher.set(rate.TeacherId,[]);byTeacher.get(rate.TeacherId).push(rate)}
 for(const item of allocation.items){for(const p of item.plan){const source=item.cash.filter(e=>e.calendarId===p.calendarId),s=bySession.get(p.calendarId);if(!source.length)continue
  const issue=code=>issues.push({code,billId:item.billId,itemId:item.itemId,courseId:item.courseId,calendarIds:[p.calendarId],teacherId:s?.TeacherId??null})
  if(!s||s.CourseId!==item.courseId||!isId(s.TeacherId)||s.sessionKind!=='regular'){issue('SESSION_IDENTITY_REVIEW');continue}
  const span=interval(s),original=interval(p.original)
  if(!span||!original||span[0]!==original[0]||span[1]!==original[1]){issue('SESSION_SNAPSHOT_CHANGED');continue}
  if(s.status==='cancelled'){issue('PAID_SESSION_CANCELLED');continue}
  if(s.status!=='completed')continue
  const teachingOn=getTaipeiDate(new Date(span[0])),completedOn=getTaipeiDate(new Date(span[1]))
  if(completedOn>today){issue('COMPLETION_IN_FUTURE');continue}
  const rate=teachingRate(byTeacher.get(s.TeacherId)??[],s.CourseId,teachingOn)
  if(!rate){issue('TEACHING_RATE_UNKNOWN');continue}
  if(rate.kind!=='revenue_share')continue
  if(roundedShare(0,rate.rate)===null){issue('REVENUE_RATE_INVALID');continue}
  const grouped=new Map();let invalid=false
  for(const e of source){if(!isTaipeiDateKey(e.date)||e.date>today||!Number.isSafeInteger(e.amount)){invalid=true;break}const eligibleOn=e.date>completedOn?e.date:completedOn,m=eligibleOn.slice(0,7);if(!grouped.has(m))grouped.set(m,[]);grouped.get(m).push({...e,eligibleOn})}
  if(invalid){issue('REVENUE_CASH_DATE_UNKNOWN');continue}
  let cumulative=0,recognized=0;const proposed=[]
  for(const [month,events] of [...grouped].sort(([a],[b])=>a.localeCompare(b))){const net=events.reduce((n,e)=>n+e.amount,0);cumulative+=net;const target=roundedShare(cumulative,rate.rate);if(target===null||cumulative>p.amount){invalid=true;break}const delta=target-recognized;recognized=target
   proposed.push({key:`share:${item.itemId}:${s.id}`,kind:'revenue_share',TeacherId:s.TeacherId,month,amount:delta,rate:rate.rate,agreementId:rate.id,source:{billId:item.billId,itemId:item.itemId,calendarId:s.id,teacherId:s.TeacherId,courseId:s.CourseId,version:s.version,issuedSnapshotHash:item.issuedSnapshotHash,planSnapshotId:item.planSnapshotId??null,planOrigin:item.planOrigin??null,original:p.original,sessionAmount:p.amount,teachingOn,completedOn,net,cumulative,recognized,events:events.sort((a,b)=>a.eligibleOn.localeCompare(b.eligibleOn)||a.allocationId-b.allocationId||(a.refundId??0)-(b.refundId??0))}})
  }
  if(invalid)issue('REVENUE_BALANCE_REVIEW');else rows.push(...proposed)
 }}
 return {rows,issues}
}
module.exports={roundedShare,recognizeRevenue}
