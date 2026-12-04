const { parseFilters, createAuditQueryService } = require('../services/auditQueryService')
const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const { sendPageError } = require('../utils/pageError')
const { getPageOffset, getPagination, getPaginationLinks } = require('../utils/pagination')
const pageSize=20
async function list(req,res) {
  if(!isEffectiveAdmin(req.user))return sendPageError(res,403)
  res.set('Cache-Control','no-store')
  const filters=parseFilters(req.query),page=getPageOffset(req.query.page,pageSize)
  const historyPreview=req.query.format==='history'
  if(historyPreview&&(!filters||!['meeting','diary','SchoolAnnouncement'].includes(filters.type)||!filters.entity))return sendPageError(res,400)
  if(!filters||!page)return sendPageError(res,400,'操作紀錄篩選條件不合法。')
  const result=await createAuditQueryService(require('../models')).list(req.user,filters,{offset:page.offset,limit:pageSize})
  if(!result)return sendPageError(res,403)
  if(historyPreview)return res.json({count:result.count,rows:result.rows.map(({id,title,time,actor,action,changes,reason})=>({id,title,time,actor,action,changes,reason}))})
  const url=(number,detail='')=>{
    const q=new URLSearchParams(Object.entries({...filters,page:String(number),detail}).filter(([,v])=>v))
    return '/admin/audit-logs?'+q.toString()
  }
  const pagination=getPagination({page:page.page,pageSize,totalCount:result.count})
  if(page.page>pagination.totalPages)return res.redirect(url(pagination.totalPages))
  const options=(list,key)=>{
    if(filters[key]&&!list.some(item=>item.value===filters[key]))list=[...list,{value:filters[key],label:filters[key]}]
    return list.map(item=>({...item,selected:item.value===filters[key]}))
  }
  return res.render('admin/audit/index',{filters,types:options(result.types,'type'),actions:options(result.actions,'action'),actors:options(result.accounts,'actor'),
    total:result.count,page:page.page,totalPages:pagination.totalPages,rows:result.rows.map(row=>({...row,detailUrl:url(page.page,String(row.id))+'#audit-detail'})),
    detail:result.rows.find(row=>String(row.id)===filters.detail),closeUrl:url(page.page),history:Boolean(filters.type&&filters.entity),historyBack:filters.type==='meeting'?'/cramschool/meetings':filters.type==='SchoolAnnouncement'?'/admin/announcements':null,...getPaginationLinks(pagination,n=>url(n))})
}
module.exports={list}
