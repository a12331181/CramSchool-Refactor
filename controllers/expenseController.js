const {expenseService}=require('../services/expenseService')
const {getTaipeiDate}=require('../utils/date')
const {id}=require('../services/expenseRules')
const {sendPageError}=require('../utils/pageError')
const base='/admin/expenses'
const errors={FORBIDDEN:'權限已變更，請重新登入。',NOT_FOUND:'找不到支出資料。',INVALID:'欄位不合法。',VERSION_CONFLICT:'版本月份必須晚於現有設定及當月，不能覆蓋歷史。'}
const respond=(res,r,url=base)=>r.ok?res.redirect(303,url):sendPageError(res,r.code==='FORBIDDEN'?403:r.code==='NOT_FOUND'?404:409,errors[r.code]||'支出操作未完成，請重新核對。')
async function list(req,res){const m=req.query.month??getTaipeiDate().slice(0,7),data=await expenseService().list(req.user,m);return data?res.render('admin/expenses/index',{...data,layout:'workspace',workspaceTitle:'營運支出',activeNav:'admin-home'}):sendPageError(res,400)}
async function configure(req,res){const t=req.params.id===undefined?null:id(req.params.id);if(t!==null&&!Number.isInteger(t))return sendPageError(res,400);return respond(res,await expenseService().configure(req.user,t,req.body??{}))}
async function once(req,res){const r=await expenseService().createOnce(req.user,req.body??{});return respond(res,r,`${base}?month=${encodeURIComponent(req.body?.billingMonth??'')}`)}
module.exports={list,configure,once,respond,base}
