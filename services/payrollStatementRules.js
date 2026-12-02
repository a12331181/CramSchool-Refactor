const {createHash}=require('node:crypto')
const {validMoney}=require('./salaryCalculationRules')
const {readReason}=require('../utils/accountLifecycle')
const {isTeacherNumber}=require('../utils/teacherNumber')
const {getTaipeiMonthRange,getTaipeiDate}=require('../utils/date')
function canonical(v){if(v instanceof Date)return v.toISOString();if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v??null}
const digest=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex')
const sortRows=rows=>[...rows].sort((a,b)=>a.key.localeCompare(b.key))
const sortIssues=rows=>[...rows].sort((a,b)=>digest(a).localeCompare(digest(b)))
function makeBasis({teacher,month,fixed,revenue,historical=[]}){
 const rows=sortRows([...fixed.rows,...revenue.rows]),negative=sortRows(revenue.differences),issues=sortIssues([...fixed.issues,...revenue.issues]),total=rows.reduce((n,r)=>n+r.amount,0)
 const blocked=[];if(!isTeacherNumber(teacher.number)||typeof teacher.name!=='string'||!teacher.name.trim())blocked.push('TEACHER_IDENTITY_REVIEW')
 if(fixed.requiresAttendance&&(!fixed.attendanceBasis?.id||fixed.attendanceBasis.stale))blocked.push('ATTENDANCE_REVIEW_REQUIRED')
 if(!validMoney(total)||rows.some(r=>!validMoney(r.amount))||new Set(rows.map(r=>r.key)).size!==rows.length)blocked.push('PAYROLL_TOTAL_REVIEW')
 if(negative.some(r=>!Number.isSafeInteger(r.amount)||r.amount>=0))blocked.push('PAYROLL_DIFFERENCE_REVIEW')
 return {teacher,month,rows,negative,issues,historical:sortIssues(historical),attendanceBasis:fixed.attendanceBasis??null,requiresAttendance:fixed.requiresAttendance,blocked,total:validMoney(total)?total:null}
}
function historicalDifferences(statement,expected){
 const prior=statement.snapshot?.basis;if(!prior)return [{key:`historical:${statement.id}`,code:'HISTORICAL_SNAPSHOT_UNKNOWN',statementId:statement.id,month:statement.salaryMonth,amount:null,ref:digest([statement.id,'missing'])}]
 const before=new Map([...prior.rows,...prior.negative].map(r=>[r.key,r])),after=new Map([...expected.rows,...expected.negative].map(r=>[r.key,r])),result=[]
 for(const key of [...new Set([...before.keys(),...after.keys()])].sort()){
  const old=before.get(key)??null,next=after.get(key)??null;if(digest(old)===digest(next))continue
  const amount=(next?.amount??0)-(old?.amount??0)
  // Include evidence changes even if the amount is unchanged. Do not change a verified statement.
  result.push({key,code:'HISTORICAL_SOURCE_CHANGED',statementId:statement.id,month:statement.salaryMonth,amount,previous:old?.amount??0,expected:next?.amount??0,ref:digest([statement.id,statement.version,key,old,next])})
 }
 if(digest(prior.attendanceBasis)!==digest(expected.attendanceBasis))result.push({key:`attendance:${statement.salaryMonth}`,code:'HISTORICAL_ATTENDANCE_CHANGED',statementId:statement.id,month:statement.salaryMonth,amount:null,ref:digest([statement.id,statement.version,prior.attendanceBasis,expected.attendanceBasis])})
 return result
}
function verifyInput(basis,body){
 if(basis.blocked.length||!validMoney(basis.total))return {ok:false,code:'PAYROLL_BLOCKED'}
 const reason=readReason(body.reason),raw=body.manualDelta??'0',manual=typeof raw==='string'&&/^-?(0|[1-9]\d*)$/.test(raw)?Number(raw):raw
 if(!reason||!Number.isSafeInteger(manual)||!validMoney(basis.total+manual)||String(body.employmentConfirmed)!=='1')return {ok:false,code:'INVALID_REVIEW'}
 if((basis.issues.length||basis.negative.length||basis.historical.length)&&String(body.issuesReviewed)!=='1')return {ok:false,code:'ISSUES_NOT_REVIEWED'}
 const manualReason=manual!==0?readReason(body.manualReason):null;if(manual!==0&&!manualReason)return {ok:false,code:'ADJUSTMENT_REASON_REQUIRED'}
 return {ok:true,amount:basis.total+manual,snapshot:{basis,manualDelta:manual,manualReason,reviewReason:reason,issuesReviewed:Boolean(basis.issues.length||basis.negative.length||basis.historical.length),reviewedDifferenceRefs:basis.historical.map(d=>d.ref),amount:basis.total+manual},reason}
}
function previousMonth(today){const range=getTaipeiMonthRange(today.slice(0,7));return range?getTaipeiDate(new Date(+range.monthStartAt-1)).slice(0,7):null}
module.exports={digest,makeBasis,historicalDifferences,verifyInput,previousMonth}
