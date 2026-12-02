const {createHash}=require('node:crypto')
const {readCourseCharge}=require('./tuitionChargeRules')
const {isTaipeiDateKey}=require('../utils/date')
const isId=v=>Number.isSafeInteger(v)&&v>0
const money=v=>Number.isSafeInteger(v)&&v>=0&&v<=2147483647
const fail=code=>({ok:false,code})
// Equal monthly shares (not minutes). The first ascending calendar IDs receive the remainder.
function sessionPlan(item,billingMonth,netAmount){
 const charge=readCourseCharge(item,billingMonth)
 if(item.kind!=='course_fee'||!charge||!money(netAmount)||netAmount>item.amount||!charge.calendarIds.length)return null
 const ids=[...charge.calendarIds].sort((a,b)=>a-b),q=Math.floor(netAmount/ids.length),r=netAmount%ids.length
 return ids.map((calendarId,i)=>({calendarId,amount:q+(i<r?1:0),original:item.sourceSnapshot.calendars.find(c=>c.calendarId===calendarId)}))
}
// Monotone allocation by filling the lowest paid levels first. Fixed issued shares differ by at most one.
// Binary search avoids one iteration per dollar; never allocates above the original session cap.
function fillShares(plan,paid,amount){
 if(!money(amount)||plan.length!==paid.length||plan.some((p,i)=>!money(p.amount)||!money(paid[i])||paid[i]>p.amount))return null
 const remaining=plan.reduce((n,p,i)=>n+p.amount-paid[i],0);if(amount>remaining)return null
 let lo=0,hi=plan.reduce((n,p)=>Math.max(n,p.amount),0)
 const at=level=>plan.map((p,i)=>Math.max(0,Math.min(p.amount,level)-paid[i]))
 const sum=a=>a.reduce((n,x)=>n+x,0)
 while(lo<hi){const mid=Math.floor((lo+hi+1)/2);if(sum(at(mid))<=amount)lo=mid;else hi=mid-1}
 const split=at(lo);let left=amount-sum(split)
 for(let i=0;i<plan.length&&left;i++)if(paid[i]+split[i]<plan[i].amount&&paid[i]+split[i]===lo){split[i]++;left--}
 return left===0?split:null
}
// Proportional refund within the original receipt only, preserving all integer dollars.
function proportional(amount,capacities){
 if(!money(amount)||capacities.some(v=>!money(v)))return null
 const total=capacities.reduce((n,v)=>n+v,0);if(!money(total)||amount>total)return null
 if(!total)return capacities.map(()=>0)
 const d=BigInt(total),n=BigInt(amount),parts=capacities.map((v,i)=>({i,base:Number(BigInt(v)*n/d),remainder:BigInt(v)*n%d})),out=parts.map(p=>p.base)
 let left=amount-out.reduce((n,v)=>n+v,0)
 for(const p of parts.sort((a,b)=>a.remainder>b.remainder?-1:a.remainder<b.remainder?1:a.i-b.i)){if(!left)break;if(out[p.i]<capacities[p.i]){out[p.i]++;left--}}
 return left===0?out:null
}
function allocateReceipts(plan,receipts,refunds){
 if(!Array.isArray(plan)||!plan.length)return fail('SESSION_PLAN_UNKNOWN')
 const events=[],seen=new Set(),paid=plan.map(()=>0),allocations=new Map(),cash=[]
 for(const r of receipts){
  if(!isId(r.allocationId)||seen.has(r.allocationId)||!isId(r.paymentId)||!money(r.amount)||!r.amount||!isTaipeiDateKey(r.paidOn)||!r.recordedAt||!Number.isFinite(+new Date(r.recordedAt)))return fail('RECEIPT_SOURCE_UNKNOWN')
  seen.add(r.allocationId);const created=+new Date(r.recordedAt);events.push({type:'receipt',time:created,row:r})
  if(r.corrected){const corrected=+new Date(r.correctedAt);if(!r.correctedAt||!Number.isFinite(corrected)||corrected<created)return fail('CORRECTION_SOURCE_UNKNOWN');events.push({type:'correct',time:corrected,row:r})}
 }
 // Payment creation timestamps are second precision. Refuse ambiguous correction/re-payment ordering.
 for(const e of events.filter(e=>e.type==='correct'))if(events.some(x=>x.type==='receipt'&&x.row.allocationId!==e.row.allocationId&&Math.floor(x.time/1000)===Math.floor(e.time/1000)))return fail('CORRECTION_ORDER_UNKNOWN')
 events.sort((a,b)=>a.time-b.time||(a.type==='receipt'?0:1)-(b.type==='receipt'?0:1)||a.row.allocationId-b.row.allocationId)
 for(const e of events){const r=e.row;if(e.type==='correct'){const p=allocations.get(r.allocationId);if(!p)return fail('CORRECTION_SOURCE_UNKNOWN');p.amounts.forEach((v,i)=>paid[i]-=v);continue}
  const amounts=fillShares(plan,paid,r.amount);if(!amounts)return fail('RECEIPT_EXCEEDS_SESSION_PLAN');amounts.forEach((v,i)=>paid[i]+=v);allocations.set(r.allocationId,{...r,amounts,refunded:amounts.map(()=>0)})
 }
 const refundIds=new Set()
 for(const r of [...refunds].sort((a,b)=>a.refundId-b.refundId||a.allocationId-b.allocationId)){
  const p=allocations.get(r.allocationId),key=`${r.refundId}:${r.allocationId}`
  if(!p||p.corrected||!isId(r.refundId)||refundIds.has(key)||!money(r.amount)||!r.amount||!isTaipeiDateKey(r.refundedOn)||r.refundedOn<p.paidOn)return fail('REFUND_SOURCE_UNKNOWN')
  refundIds.add(key);const amounts=proportional(r.amount,p.amounts.map((v,i)=>v-p.refunded[i]));if(!amounts)return fail('REFUND_EXCEEDS_RECEIPT');amounts.forEach((v,i)=>{p.refunded[i]+=v;if(v)cash.push({calendarId:plan[i].calendarId,allocationId:p.allocationId,paymentId:p.paymentId,refundId:r.refundId,date:r.refundedOn,amount:-v})})
 }
 for(const p of allocations.values())if(!p.corrected)p.amounts.forEach((v,i)=>{if(v)cash.push({calendarId:plan[i].calendarId,allocationId:p.allocationId,paymentId:p.paymentId,refundId:null,date:p.paidOn,amount:v})})
 return {ok:true,plan,receipts:[...allocations.values()],cash}
}
function canonical(v){if(v instanceof Date)return v.toISOString();if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v??null}
function planDigest(itemId,hash,plan){return createHash('sha256').update(JSON.stringify(canonical(['salary-tuition-plan-v1',itemId,hash,plan]))).digest('hex')}
function issuedPlans(bill,items,payable,hash,origin,recordedAt){return items.filter(i=>i.kind==='course_fee'&&i.amount>0).map(i=>{const net=payable?.find(p=>p.itemId===i.id)?.amount,plan=sessionPlan(i,bill.billingMonth,net);return {TuitionBillItemId:i.id,issuedSnapshotHash:hash,plan,sourceDigest:planDigest(i.id,hash,plan),origin,recordedAt}})}
function checkPlan(saved,line,bill,net){const expected=sessionPlan(line,bill.billingMonth,net);return saved&&saved.TuitionBillItemId===line.id&&saved.issuedSnapshotHash===bill.issuedSnapshotHash&&['issued','verified_backfill'].includes(saved.origin)&&saved.sourceDigest===planDigest(line.id,bill.issuedSnapshotHash,saved.plan)&&saved.sourceDigest===planDigest(line.id,bill.issuedSnapshotHash,expected)?saved.plan:null}
module.exports={sessionPlan,fillShares,proportional,allocateReceipts,issuedPlans,checkPlan}
