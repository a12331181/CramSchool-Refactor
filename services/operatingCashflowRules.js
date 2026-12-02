const {getTaipeiMonthRange,isTaipeiDateKey,getTaipeiDate}=require('../utils/date')
const {ledgerState}=require('./expenseLedgerRules')
const {month,ok,fail}=require('./expenseRules')
function reportRange(m,today){if(!month(m)||m>today.slice(0,7))return null;const r=getTaipeiMonthRange(m),end=new Date(r.nextMonthStart+'T00:00:00Z');end.setUTCDate(0);const monthEnd=end.toISOString().slice(0,10);return {...r,monthEnd,cutoff:monthEnd<today?monthEnd:today}}
function dueStatus(o,s,today){
 if(!s.ok||s.cancelled||s.remaining===0||!isTaipeiDateKey(o.dueOn)||!Number.isInteger(o.leadDays)||o.leadDays<0)return null
 const days=Math.round((Date.parse(o.dueOn+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000)
 return days<0?'逾期':days<=o.leadDays?'即將到期':null
}
function groupedEvents(events){const map=new Map();for(const e of events){if(!map.has(e.ExpenseObligationId))map.set(e.ExpenseObligationId,[]);map.get(e.ExpenseObligationId).push(e)}return map}
function expenseRows(obligations,events,m,today){
 const range=reportRange(m,today);if(!range)return fail('INVALID_MONTH')
 const grouped=groupedEvents(events),cash=[],balances=[],reviews=[],totals={paid:0,refunded:0,monthPayable:0,endOutstanding:0,currentOutstanding:0,unknownMonth:0,unknownEnd:0,unknownCurrent:0}
 for(const o of obligations){
  const history=grouped.get(o.id)??[];grouped.delete(o.id)
  const current=ledgerState(o,history,today),relevant=o.billingMonth<=m||history.some(e=>e.cashOn>=range.monthStart&&e.cashOn<=range.cutoff)
  if(!current.ok||!month(o.billingMonth)||!isTaipeiDateKey(o.dueOn)||!Number.isInteger(o.leadDays)||o.leadDays<0||o.leadDays>365){if(relevant||!month(o.billingMonth))reviews.push({id:o.id,name:o.name,reason:'支出帳本或設定待核對'});continue}
  for(const e of current.cash){if(e.cashOn<range.monthStart||e.cashOn>range.cutoff)continue;const paid=e.kind==='payment'?e.amount:0,refunded=e.kind==='refund'?e.amount:0;totals.paid+=paid;totals.refunded+=refunded;cash.push({id:e.id,obligationId:o.id,name:o.name,billingMonth:o.billingMonth,date:e.cashOn,kind:e.kind,paid,refunded,method:e.paymentMethod})}
  if(o.billingMonth>m)continue
  const end=ledgerState(o,history,today,range.cutoff);if(!end.ok){reviews.push({id:o.id,name:o.name,reason:'期末餘額待核對'});continue}
  if(o.billingMonth===m&&!end.cancelled){if(end.amount===null)totals.unknownMonth++;else totals.monthPayable+=end.amount}
  if(!end.cancelled&&end.remaining===null)totals.unknownEnd++;else totals.endOutstanding+=end.remaining??0
  if(!current.cancelled&&current.remaining===null)totals.unknownCurrent++;else totals.currentOutstanding+=current.remaining??0
  balances.push({id:o.id,name:o.name,billingMonth:o.billingMonth,dueOn:o.dueOn,endAmount:end.cancelled?0:end.amount,endRemaining:end.remaining,currentRemaining:current.remaining,cancelled:current.cancelled,reminder:dueStatus(o,current,today)})
 }
 for(const [id,rows] of grouped){if(rows.some(e=>e.cashOn>=range.monthStart&&e.cashOn<=range.cutoff))reviews.push({id,reason:'找不到支出主檔'})}
 if(Object.values(totals).some(v=>!Number.isSafeInteger(v)))return fail('TOTAL_REVIEW')
 return ok({cash:cash.sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id),balances,reviews,totals:{...totals,net:totals.paid-totals.refunded}})
}
function tuitionBalances(bills,data,m,today){
 const range=reportRange(m,today),rows=[],reviews=[];let endOutstanding=0,currentOutstanding=0
 if(!range)return fail('INVALID_MONTH')
 for(const b of bills){const f=data.get(b.id),issued=b.issuedAt instanceof Date&&!Number.isNaN(b.issuedAt.getTime())?getTaipeiDate(b.issuedAt):null
  if(!issued||issued>today||!month(b.billingMonth)||!f?.paymentStatus?.ok||!Array.isArray(f.payments)||f.payments.some(p=>!isTaipeiDateKey(p.time)||p.time>today)||b.currency!=='TWD'){reviews.push({id:b.id,name:b.studentNameSnapshot,reason:'正式學費帳單或收款日期待核對'});continue}
  if(issued>range.cutoff||b.billingMonth>m)continue
  // 真實學費退款不重新開啟應收，沿用原有學費收款規則。
  const end=b.totalAmount-f.payments.filter(p=>p.time<=range.cutoff).reduce((sum,p)=>sum+p.amount,0),current=f.paymentStatus.remainingAmount
  if(!Number.isSafeInteger(end)||end<0||!Number.isSafeInteger(current)||current<0){reviews.push({id:b.id,name:b.studentNameSnapshot,reason:'學費餘額待核對'});continue}
  endOutstanding+=end;currentOutstanding+=current;rows.push({id:b.id,name:b.studentNameSnapshot,billingMonth:b.billingMonth,endRemaining:end,currentRemaining:current})
 }
 return [endOutstanding,currentOutstanding].every(Number.isSafeInteger)?ok({rows,reviews,endOutstanding,currentOutstanding}):fail('TOTAL_REVIEW')
}
function generationGaps(templates,versions,horizon){const rows=[];for(const t of templates){const first=versions.filter(v=>v.ExpenseTemplateId===t.id).map(v=>v.effectiveMonth).sort()[0];if(!first||first<=horizon&&(!t.generatedThrough||t.generatedThrough<horizon))rows.push({id:t.id,name:`固定支出 #${t.id}`,reason:`尚未確認生成至 ${horizon}`})}return rows}
function cashSummary(tuition,expense){if(!tuition.ok||!expense.ok)return fail('TOTAL_REVIEW');const {received,refunded}=tuition.totals,net=received-refunded-expense.totals.net;return [received,refunded,net].every(Number.isSafeInteger)?ok({received,refunded,expensePaid:expense.totals.paid,expenseRefunded:expense.totals.refunded,expenseNet:expense.totals.net,netBeforePayroll:net}):fail('TOTAL_REVIEW')}
module.exports={reportRange,dueStatus,groupedEvents,expenseRows,tuitionBalances,generationGaps,cashSummary}
