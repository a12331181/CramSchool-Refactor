const test=require('node:test'),assert=require('node:assert/strict')
const {expenseRows,dueStatus,cashSummary,tuitionBalances,generationGaps}=require('../services/operatingCashflowRules')
const {buildOperatingCashflowCsv}=require('../utils/operatingCashflowCsv')
const now='2026-12-02',o={id:1,name:'=租金',initialAmount:1000,amount:1000,billingMonth:'2026-11',dueOn:'2026-11-30',leadDays:7,isCancelled:false,version:2}
const p={id:1,ExpenseObligationId:1,kind:'payment',amount:600,cashOn:'2026-11-30',paymentMethod:'cash',recordedAt:new Date('2026-11-30T00:00:00Z')},r={...p,id:2,kind:'refund',amount:100,cashOn:'2026-12-01',sourceEventId:1,recordedAt:new Date('2026-12-01T00:00:00Z')}
test('cash month independent of payable month; period-end and current balances distinct',()=>{
 const nov=expenseRows([o],[p,r],'2026-11',now),dec=expenseRows([o],[p,r],'2026-12',now);assert.deepEqual([nov.totals.monthPayable,nov.totals.paid,nov.totals.refunded,nov.totals.endOutstanding,nov.totals.currentOutstanding],[1000,600,0,400,500]);assert.deepEqual([dec.totals.monthPayable,dec.totals.paid,dec.totals.refunded,dec.totals.net,dec.totals.endOutstanding],[0,0,100,-100,500]);assert.equal(cashSummary({ok:true,totals:{received:2000,refunded:500}},nov).netBeforePayroll,900)
})
test('unknown payable and invalid ledger separately surfaced; correction restates original cash date',()=>{
 const unknown={...o,id:2,name:'水電',amount:null,initialAmount:null,version:0},invalid={...o,id:3,version:1};const corrected={...o,version:3},c={id:3,ExpenseObligationId:1,kind:'correct',correctsEventId:2,recordedAt:new Date('2026-12-02T00:00:00Z')}
 const data=expenseRows([corrected,unknown,invalid],[p,r,c],'2026-12',now);assert.equal(data.totals.refunded,0);assert.equal(data.totals.unknownEnd,1);assert.equal(data.reviews.length,1);assert.equal(data.totals.endOutstanding,400)
})
test('reminders survive month boundary and clear for zero/cancelled, including unknown overdue',()=>{
 assert.equal(dueStatus(o,{ok:true,remaining:500},now),'逾期');assert.equal(dueStatus(o,{ok:true,remaining:null},now),'逾期');assert.equal(dueStatus(o,{ok:true,remaining:0},now),null);assert.equal(dueStatus(o,{ok:true,remaining:500,cancelled:true},now),null);assert.equal(dueStatus({...o,dueOn:'2026-12-09'},{ok:true,remaining:5},now),'即將到期');assert.equal(generationGaps([{id:1,generatedThrough:'2026-10'}],[{ExpenseTemplateId:1,effectiveMonth:'2026-09'}],'2026-11').length,1)
})
test('tuition receivables use original paid allocations and historical cutoff',()=>{
 const b={id:1,currency:'TWD',billingMonth:'2026-11',issuedAt:new Date('2026-11-01T00:00:00Z'),totalAmount:1000},data=new Map([[1,{paymentStatus:{ok:true,remainingAmount:100},payments:[{time:'2026-11-30',amount:600},{time:'2026-12-02',amount:300}]}]])
 const balance=tuitionBalances([b],data,'2026-11',now);assert.equal(balance.endOutstanding,400);assert.equal(balance.currentOutstanding,100)
})
test('CSV contains same totals and sanitized text, parent grouped tuition cash once',()=>{
 const expense=expenseRows([o],[p,r],'2026-11',now),tuition={ok:true,totals:{received:2000,refunded:0},rows:[{id:8,paymentGroupId:8,kind:'payment',amount:2000,date:'2026-11-20',studentName:'A'}]},summary=cashSummary(tuition,expense),csv=buildOperatingCashflowCsv({month:'2026-11',cutoff:'2026-11-30',expense,tuition,summary,receivable:{rows:[],endOutstanding:0,currentOutstanding:0},reviewRows:[]});assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.includes('文字：=租金'));assert.equal((csv.match(/group-8/g)||[]).length,1);assert.ok(csv.includes('1400'));assert.ok(csv.includes('薪資未納入'))
})
