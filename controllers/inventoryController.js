const {randomUUID}=require('node:crypto')
const {inventoryService}=require('../services/inventoryService')
const {readPositiveId}=require('../utils/formNumbers')
const {sendPageError}=require('../utils/pageError')
const {formatTaipeiDateTime}=require('../utils/date')
const base='/cramschool/inventory'
const labels={initial:'初始入庫',in:'入庫',out:'出庫',return:'退回入庫',count:'盤點',correction:'更正沖銷',transfer_out:'移轉出庫',transfer_in:'移轉入庫'}
const errors={REQUEST_CONFLICT:'移轉請求識別碼已用於不同內容，請回到庫存頁核對。',UNIT_MISMATCH:'來源與目的教材的單位不同，不可移轉。',CORRECTION_UNAVAILABLE:'找不到可沖銷的原始異動；移轉不可單邊沖銷。',ALREADY_CORRECTED:'此筆異動已沖銷，不能重複更正。',FORBIDDEN:'沒有庫存管理權限，請重新登入。',NOT_FOUND:'找不到班級或教材。',CLOSED:'班級已關閉，庫存只能查閱。',DUPLICATE:'同班已有同名教材（含停用）。',STALE:'庫存已變更，請返回重新整理。',INVALID:'欄位不合法，請核對數量及原因。',INVALID_BALANCE:'數量不合法或會導致負庫存／溢位。',INACTIVE:'教材已停用。',HISTORY:'已有異動歷史，不允許刪除或直接更名。',NONZERO:'庫存必須歸零。'}
const respond=(res,result,url)=>result.ok?res.redirect(303,url):sendPageError(res,result.code==='FORBIDDEN'?403:result.code==='NOT_FOUND'?404:409,errors[result.code]||'無法完成庫存操作。')
async function list(req,res){
 const courses=await inventoryService().courses(req.user)
 return res.render('inventory/courses',{courses:courses.map((course,index)=>({...course,rowNumber:index+1}))})
}
async function read(req,res){
 const courseId=readPositiveId(req.params.courseId),itemId=req.params.itemId===undefined?null:readPositiveId(req.params.itemId),page=req.query.page===undefined?1:readPositiveId(req.query.page)
 if(!Number.isInteger(courseId)||itemId!==null&&!Number.isInteger(itemId)||!Number.isInteger(page)||page>1000000)return sendPageError(res,400)
 const data=await inventoryService().read(req.user,courseId,itemId,page)
 if(!data)return sendPageError(res,404)
 if(itemId===null)return res.render('inventory/course',data)
 const last=Math.max(1,Math.ceil(data.count/50))
 if(page>last)return res.redirect(`${base}/${courseId}/${itemId}?page=${last}`)
 return res.render('inventory/item',{...data,movements:data.movements.map(m=>({...m,kindLabel:labels[m.kind]??m.kind,time:formatTaipeiDateTime(m.occurredAt)})),previous:page>1?page-1:null,next:page<last?page+1:null})
}
async function create(req,res){
 const courseId=readPositiveId(req.params.courseId)
 if(!Number.isInteger(courseId))return sendPageError(res,400)
 const result=await inventoryService().create(req.user,courseId,req.body??{})
 return respond(res,result,`${base}/${courseId}/${result.id}`)
}
async function edit(req,res){
 const courseId=readPositiveId(req.params.courseId),itemId=readPositiveId(req.params.itemId)
 if(!Number.isInteger(courseId)||!Number.isInteger(itemId))return sendPageError(res,400)
 const result=await inventoryService().edit(req.user,courseId,itemId,req.body??{})
 return respond(res,result,`${base}/${courseId}${result.deleted?'':'/'+itemId}`)
}
async function transferForm(req,res){
 const courseId=readPositiveId(req.params.courseId),itemId=readPositiveId(req.params.itemId)
 if(!Number.isInteger(courseId)||!Number.isInteger(itemId))return sendPageError(res,400)
 const data=await inventoryService().transferOptions(req.user,courseId,itemId)
 if(!data)return sendPageError(res,404)
 return res.render('inventory/transfer',{...data,requestKey:randomUUID()})
}
async function transfer(req,res){
 const courseId=readPositiveId(req.params.courseId),itemId=readPositiveId(req.params.itemId)
 if(!Number.isInteger(courseId)||!Number.isInteger(itemId))return sendPageError(res,400)
 const result=await inventoryService().transfer(req.user,courseId,itemId,req.body??{})
 return respond(res,result,`${base}/${courseId}/${itemId}`)
}
module.exports={list,read,create,edit,transferForm,transfer}
