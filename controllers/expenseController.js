const {expenseService}=require('../services/expenseService')
const {getTaipeiDate}=require('../utils/date')
const {randomUUID}=require('node:crypto')
const {expenseLedgerService}=require('../services/expenseLedgerService')
const {id}=require('../services/expenseRules')
const {sendPageError}=require('../utils/pageError')
const base='/admin/expenses'
const errors={FORBIDDEN:'權限已變更，請重新登入。',NOT_FOUND:'找不到支出資料。',INVALID:'欄位不合法。',VERSION_CONFLICT:'版本月份必須晚於現有設定及當月，不能覆蓋歷史。'}
const respond=(res,r,url=base)=>r.ok?res.redirect(303,url):sendPageError(res,r.code==='FORBIDDEN'?403:r.code==='NOT_FOUND'?404:409,errors[r.code]||'支出操作未完成，請重新核對。')
async function list(req,res){const m=req.query.month??getTaipeiDate().slice(0,7),data=await expenseService().list(req.user,m);return data?res.render('admin/expenses/index',{...data,layout:'workspace',workspaceTitle:'營運支出',activeNav:'admin-home'}):sendPageError(res,400)}
async function configure(req,res){const t=req.params.id===undefined?null:id(req.params.id);if(t!==null&&!Number.isInteger(t))return sendPageError(res,400);return respond(res,await expenseService().configure(req.user,t,req.body??{}))}
async function once(req,res){const r=await expenseService().createOnce(req.user,req.body??{});return respond(res,r,`${base}?month=${encodeURIComponent(req.body?.billingMonth??'')}`)}
async function detail(req,res){const n=id(req.params.id);if(!Number.isInteger(n))return sendPageError(res,400);const data=await expenseLedgerService().detail(req.user,n);if(!data)return sendPageError(res,404);const {state,obligation,events}=data;const labels={payment:'實際付款',refund:'供應商退款',correct:'錯誤沖銷（非現金）',adjust:'金額調整',cancel:'取消'};return res.render('admin/expenses/detail',{...data,events:events.map(e=>({...e,label:labels[e.kind],corrected:state.corrected?.has(e.id),unknown:e.amount===null,canCorrect:state.ok&&!obligation.isCancelled&&['payment','refund'].includes(e.kind)&&!state.corrected.has(e.id),requestKey:randomUUID()})),canWrite:state.ok&&!obligation.isCancelled,unknown:state.amount===null,remainingUnknown:state.remaining===null,today:getTaipeiDate(),paymentKey:randomUUID(),refundKey:randomUUID(),adjustKey:randomUUID(),cancelKey:randomUUID(),layout:'workspace',workspaceTitle:'支出明細',activeNav:'admin-home'})}
async function record(req,res){const n=id(req.params.id);if(!Number.isInteger(n))return sendPageError(res,400);return respond(res,await expenseLedgerService().record(req.user,n,req.body??{}),`${base}/${n}`)}
module.exports={list,configure,once,detail,record,respond,base}
