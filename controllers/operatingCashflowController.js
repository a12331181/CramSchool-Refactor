const {operatingCashflowService}=require('../services/operatingCashflowService')
const {getTaipeiDate}=require('../utils/date')
const {sendPageError}=require('../utils/pageError')
const {buildOperatingCashflowCsv}=require('../utils/operatingCashflowCsv')
const base='/admin/expenses/report'
const unknown=v=>v===null?'未知':v
async function report(req,res){const month=req.query.month??getTaipeiDate().slice(0,7),format=req.query.format??'html';if(!['html','print','csv'].includes(format))return sendPageError(res,400);const data=await operatingCashflowService().report(req.user,month);if(!data.ok)return sendPageError(res,data.code==='FORBIDDEN'?403:data.code==='INVALID_MONTH'?400:422);res.set('Cache-Control','no-store');if(format==='csv'){res.attachment(`operating-cashflow-${month}.csv`);res.set('Content-Type','text/csv; charset=utf-8');return res.send(buildOperatingCashflowCsv(data))}return res.render('admin/expenses/report',{...data,expense:{...data.expense,balances:data.expense.balances.map(b=>({...b,endAmount:unknown(b.endAmount),endRemaining:unknown(b.endRemaining),currentRemaining:unknown(b.currentRemaining)}))},tuition:{...data.tuition,rows:data.tuition.rows.map(r=>({...r,kindLabel:r.paymentGroupId?'合併收款':r.kind==='payment'?'收款':'退費'}))},maxMonth:data.today.slice(0,7),printView:format==='print',csvUrl:`${base}?month=${month}&format=csv`,printUrl:`${base}?month=${month}&format=print`,layout:'workspace',workspaceTitle:'營運收支月報',activeNav:'admin-home'})}
module.exports={report}
