const { announcementService } = require('../services/announcementService')
const { sendPageError } = require('../utils/pageError')
const { getPageOffset, getPagination, getPaginationLinks } = require('../utils/pagination')
const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const pageSize=20
async function list(req,res) {
  const p=getPageOffset(req.query.page,pageSize)
  if(!p)return sendPageError(res,400)
  const result=await announcementService().listPublished(req.user,{offset:p.offset,limit:pageSize})
  const pagination=getPagination({page:p.page,pageSize,totalCount:result.count})
  const url=page=>`/cramschool/announcements?page=${page}`
  if(p.page>pagination.totalPages)return res.redirect(url(pagination.totalPages))
  return res.render('school/announcements',{announcements:result.rows,canManage:isEffectiveAdmin(req.user),...getPaginationLinks(pagination,url)})
}
async function save(req,res) {
  const {title,content,version,reason}=req.body??{}
  const service=announcementService()
  const input={viewer:req.user,id:req.params.id,title,content,version,reason}
  const row=await (req.method==='DELETE'?service.remove(input):req.params.id===undefined?service.create(input):service.update(input))
  if(!row)return sendPageError(res,409,'公告或表單已變更，或資料不合法。')
  return res.redirect(303,'/cramschool/announcements')
}
module.exports={list,save}
