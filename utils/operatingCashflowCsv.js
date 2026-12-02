const {csvCell}=require('./tuitionCashflowCsv')
function buildOperatingCashflowCsv(r){
 const s=r.summary,header=['區段','實際日期','應付／帳單月份','識別碼','項目','實收','學費退款','營運付款','供應商退款','期末應付金額','期末未收／未付','目前未收／未付','說明']
 const rows=[header,['摘要','','',r.month,'薪資前現金淨流量',s.received,s.refunded,s.expensePaid,s.expenseRefunded,'','','',s.netBeforePayroll],['摘要','','',r.month,'營運支出淨額','','',s.expenseNet,'','','','',''],['摘要',r.cutoff,r.month,'','營運應付與未付（已知）','','','','',r.expense.totals.monthPayable,r.expense.totals.endOutstanding,r.expense.totals.currentOutstanding,`當月未知 ${r.expense.totals.unknownMonth}；期末未知 ${r.expense.totals.unknownEnd}；目前未知 ${r.expense.totals.unknownCurrent}`],['摘要',r.cutoff,r.month,'','學費未收（已知）','','','','','',r.receivable.endOutstanding,r.receivable.currentOutstanding,'退款不重新開啟應收'],['說明','','','','薪資未納入，非會計淨利','','','','','','','','歷史以最新有效交易重算；目前餘額限同一批期別']]
 for(const t of r.tuition.rows)rows.push(['學費現金',t.date,t.billingMonth,t.paymentGroupId?`group-${t.id}`:`${t.kind}-${t.id}`,t.studentName,t.kind==='payment'?t.amount:0,t.kind==='refund'?t.amount:0,'','','','','',t.paymentGroupId?'合併父交易':''])
 for(const e of r.expense.cash)rows.push(['營運現金',e.date,e.billingMonth,e.id,e.name,'','',e.paid,e.refunded,'','','',e.method])
 for(const b of r.expense.balances)rows.push(['營運餘額','',b.billingMonth,b.id,b.name,'','','','',b.endAmount??'未知',b.endRemaining??'未知',b.currentRemaining??'未知',b.cancelled?'目前已取消':''])
 for(const b of r.receivable.rows)rows.push(['學費餘額','',b.billingMonth,b.id,b.name,'','','','','',b.endRemaining,b.currentRemaining,''])
 for(const a of r.reviewRows)rows.push(['待核對','','',a.id,a.name,'','','','','','','',a.reason])
 return '\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n'
}
module.exports={buildOperatingCashflowCsv}
