const {getTaipeiDate,isTaipeiDateKey}=require('../utils/date')
const {readReason}=require('../utils/accountLifecycle')
const {isRequestKey,digestOrderedRequest}=require('../utils/writeRequest')
const {MAX,int,id,amount,ok,fail}=require('./expenseRules')
const methods=['cash','transfer','other']
const validAmount=v=>Number.isInteger(v)&&v>0&&v<=MAX
const validValue=v=>v===null||Number.isInteger(v)&&v>=0&&v<=MAX
function eventInput(body,obligationId,actorId,today){
 const {kind,requestKey}=body,reason=readReason(body.reason),version=int(body.version)
 if(!reason||!isRequestKey(requestKey)||!Number.isInteger(version)||version>=MAX)return null
 let a=null,cashOn=null,paymentMethod=null,sourceEventId=null,correctsEventId=null
 if(kind==='payment'||kind==='refund'){
  a=int(body.amount);cashOn=body.cashOn;paymentMethod=body.paymentMethod
  if(!validAmount(a)||!isTaipeiDateKey(cashOn)||cashOn>today||!methods.includes(paymentMethod))return null
  if(kind==='refund'){sourceEventId=id(body.sourceEventId);if(!Number.isInteger(sourceEventId))return null}
 }else if(kind==='correct'){correctsEventId=id(body.correctsEventId);if(!Number.isInteger(correctsEventId))return null}
 else if(kind==='adjust'){a=amount(body.amount);if(!validValue(a))return null}
 else if(kind!=='cancel')return null
 const requestDigest=digestOrderedRequest([obligationId,actorId,kind,a,cashOn,paymentMethod,sourceEventId,correctsEventId,reason,version])
 return {kind,amount:a,cashOn,paymentMethod,sourceEventId,correctsEventId,reason,requestKey,requestDigest,version}
}
// Corrections are non-cash and restate the original event. Supplier refunds are actual cash.
function ledgerState(obligation,events,today,cutoff=null){
 if(!validValue(obligation.initialAmount)||!isTaipeiDateKey(today)||cutoff!==null&&!isTaipeiDateKey(cutoff))return fail('LEDGER_REVIEW')
 const rows=[...events].sort((a,b)=>a.id-b.id),byId=new Map(),corrected=new Set()
 for(const e of rows){
  if(!Number.isSafeInteger(e.id)||e.id<1||byId.has(e.id))return fail('LEDGER_REVIEW')
  if(e.kind==='correct'){
   const original=byId.get(e.correctsEventId)
   if(!original||!['payment','refund'].includes(original.kind)||corrected.has(original.id))return fail('LEDGER_REVIEW')
   corrected.add(original.id)
  }else if(!['payment','refund','adjust','cancel'].includes(e.kind))return fail('LEDGER_REVIEW')
  byId.set(e.id,e)
 }
 const cash=[],refunds=new Map(),payments=new Map();let currentAmount=obligation.initialAmount,cancelled=false,paid=0,refunded=0
 for(const e of rows){
  if(e.kind==='correct')continue
  if(e.kind==='adjust'||e.kind==='cancel'){
   if(e.kind==='adjust'&&!validValue(e.amount))return fail('LEDGER_REVIEW')
   if(!(e.recordedAt instanceof Date)||Number.isNaN(e.recordedAt.getTime()))return fail('LEDGER_REVIEW')
   if(!cutoff||getTaipeiDate(e.recordedAt)<=cutoff){if(e.kind==='adjust')currentAmount=e.amount;else cancelled=true}
   continue
  }
  if(!validAmount(e.amount)||!isTaipeiDateKey(e.cashOn)||e.cashOn>today||!methods.includes(e.paymentMethod))return fail('LEDGER_REVIEW')
  if(corrected.has(e.id))continue
  if(e.kind==='payment')payments.set(e.id,e)
  else{const p=payments.get(e.sourceEventId);if(!p||e.cashOn<p.cashOn)return fail('LEDGER_REVIEW');const total=(refunds.get(p.id)||0)+e.amount;if(total>p.amount)return fail('LEDGER_REVIEW');refunds.set(p.id,total)}
  if(!cutoff||e.cashOn<=cutoff){cash.push(e);if(e.kind==='payment')paid+=e.amount;else refunded+=e.amount}
 }
 const net=paid-refunded
 if(!Number.isSafeInteger(paid)||!Number.isSafeInteger(refunded)||net<0||!cutoff&&(obligation.amount!==currentAmount||Boolean(obligation.isCancelled)!==cancelled||obligation.version!==rows.length||net>0&&(currentAmount===null||net>currentAmount)||cancelled&&net!==0))return fail('LEDGER_REVIEW')
 return ok({amount:currentAmount,cancelled,paid,refunded,net,remaining:cancelled?0:currentAmount===null?null:Math.max(0,currentAmount-net),cash,corrected,payments:[...payments.values()].map(p=>({...p,refundable:p.amount-(refunds.get(p.id)||0)}))})
}
function proposedChange(o,events,input,today,recordedAt){
 const state=ledgerState(o,events,today);if(!state.ok)return state
 if(o.isCancelled)return fail('CANCELLED')
 const next={...o,version:o.version+1}
 if(input.kind==='payment'){
  if(state.remaining===null||input.amount>state.remaining)return fail('EXCEEDS_PAYABLE')
 }else if(input.kind==='refund'){
  const p=state.payments.find(p=>p.id===input.sourceEventId)
  if(!p||p.refundable<input.amount||input.cashOn<p.cashOn)return fail('REFUND_UNAVAILABLE')
 }else if(input.kind==='correct'){
  const original=events.find(e=>e.id===input.correctsEventId)
  if(!original||!['payment','refund'].includes(original.kind)||state.corrected.has(original.id))return fail('CORRECTION_UNAVAILABLE')
  if(original.kind==='payment'&&state.payments.find(p=>p.id===original.id)?.refundable!==original.amount)return fail('CORRECTION_UNAVAILABLE')
  if(original.kind==='refund'&&(o.amount===null||state.net+original.amount>o.amount))return fail('EXCEEDS_PAYABLE')
 }else if(input.kind==='adjust'){
  if(input.amount===null&&state.net>0||input.amount!==null&&input.amount<state.net)return fail('EXCEEDS_PAYABLE')
  next.amount=input.amount
 }else if(input.kind==='cancel'){
  // A fully refunded actual payment still has cash history and cannot be cancelled arbitrarily.
  if(state.paid>0)return fail('HAS_PAYMENT_HISTORY')
  next.isCancelled=true
 }
 const candidate={...input,id:events.reduce((max,e)=>Math.max(max,e.id),0)+1,recordedAt}
 const result=ledgerState(next,[...events,candidate],today)
 return result.ok?ok({next:{version:next.version,amount:next.amount,isCancelled:next.isCancelled},state:result}):result
}
module.exports={eventInput,ledgerState,proposedChange}
