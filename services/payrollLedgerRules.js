const {eventInput,ledgerState,proposedChange}=require('./expenseLedgerRules')
const {digest}=require('./payrollStatementRules')
const {validMoney}=require('./salaryCalculationRules')
const {readReason}=require('../utils/accountLifecycle')
const {isRequestKey,digestOrderedRequest}=require('../utils/writeRequest')
const {int,MAX,ok,fail}=require('./expenseRules')
const adjustments=['bonus','supplement','adjust']
function verifiedSnapshotValid(row){const s=row.snapshot,b=s?.basis;return row.status==='verified'&&b&&Array.isArray(b.rows)&&validMoney(row.amount)&&validMoney(row.currentAmount)&&Number.isSafeInteger(row.ledgerVersion)&&row.ledgerVersion>=0&&digest(b)===row.sourceDigest&&b.teacher?.id===row.TeacherId&&b.month===row.salaryMonth&&b.rows.every(r=>validMoney(r.amount))&&b.rows.reduce((n,r)=>n+r.amount,0)===b.total&&Number.isSafeInteger(s.manualDelta)&&b.total+s.manualDelta===row.amount&&s.amount===row.amount}
const obligation=row=>({initialAmount:row.amount,amount:row.currentAmount,version:row.ledgerVersion,isCancelled:false})
function payrollState(row,events,today,cutoff=null){
 if(!verifiedSnapshotValid(row))return fail('PAYROLL_SNAPSHOT_REVIEW')
 let amount=row.amount;const seen=new Set()
 for(const e of [...events].sort((a,b)=>a.id-b.id)){if(e.kind==='adjust'){
   if(!adjustments.includes(e.adjustmentKind)||!readReason(e.sourceRef)||seen.has(e.sourceRef)||!Number.isSafeInteger(e.delta)||!e.delta||e.adjustmentKind!=='adjust'&&e.delta<0||!validMoney(e.amount)||amount+e.delta!==e.amount)return fail('PAYROLL_ADJUSTMENT_REVIEW')
   amount=e.amount;seen.add(e.sourceRef)
  }else if(e.kind==='cancel'||e.adjustmentKind!=null||e.delta!=null||e.sourceRef!=null)return fail('PAYROLL_EVENT_REVIEW')
  if(e.cashOn&&e.cashOn<`${row.salaryMonth}-01`)return fail('PAYROLL_CASH_DATE_REVIEW')
 }
 if(amount!==row.currentAmount)return fail('PAYROLL_ADJUSTMENT_REVIEW')
 return ledgerState(obligation(row),events,today,cutoff)
}
function payrollEventInput(body,statementId,actorId,today){
 if(!adjustments.includes(body.kind)){if(!['payment','refund','correct'].includes(body.kind))return null;const input=eventInput(body,statementId,actorId,today);return input?{...input,adjustmentKind:null,sourceRef:null,delta:null}:null}
 const reason=readReason(body.reason),sourceRef=readReason(body.sourceRef),version=int(body.version),raw=body.amount,delta=typeof raw==='string'&&/^-?(0|[1-9]\d*)$/.test(raw)?Number(raw):raw
 if(!reason||!sourceRef||sourceRef.length>120||!isRequestKey(body.requestKey)||!Number.isInteger(version)||version>=MAX||!Number.isSafeInteger(delta)||!delta||Math.abs(delta)>MAX||body.kind!=='adjust'&&delta<0)return null
 return {kind:'adjust',adjustmentKind:body.kind,sourceRef,delta,amount:null,cashOn:null,paymentMethod:null,sourceEventId:null,correctsEventId:null,reason,requestKey:body.requestKey,requestDigest:digestOrderedRequest([statementId,actorId,body.kind,sourceRef,delta,reason,version]),version}
}
function proposePayrollEvent(row,events,input,today,recordedAt){
 const state=payrollState(row,events,today);if(!state.ok)return state
 if(input.version!==row.ledgerVersion)return fail('STALE')
 if(input.cashOn&&input.cashOn<`${row.salaryMonth}-01`)return fail('PAYROLL_CASH_DATE_REVIEW')
 let entry={...input};if(entry.kind==='adjust'){if(events.some(e=>e.sourceRef===entry.sourceRef))return fail('ADJUSTMENT_SOURCE_EXISTS');entry.amount=row.currentAmount+entry.delta;if(!validMoney(entry.amount))return fail('INVALID_AMOUNT')}
 const change=proposedChange(obligation(row),events,entry,today,recordedAt);if(!change.ok)return change
 return ok({entry,next:{ledgerVersion:change.next.version,currentAmount:change.next.amount},state:change.state})
}
module.exports={verifiedSnapshotValid,payrollState,payrollEventInput,proposePayrollEvent}
