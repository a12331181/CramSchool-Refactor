const { announcementService } = require('../services/announcementService')
const { sendPageError } = require('../utils/pageError')
const { getPageOffset, getPagination, getPaginationLinks } = require('../utils/pagination')
const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const { returnUrl } = require('../utils/workspaceNavigation')
const root = '/admin/announcements'
const pageSize = 20

function createAdminAnnouncementController(service = announcementService, error = sendPageError) {
  const adminOnly = handler => async (req, res) => {
    if (!isEffectiveAdmin(req.user)) return error(res, 403)
    return handler(req, res)
  }
  const back = res => returnUrl(res.locals?.workspaceNav, root)
  const read = async (req, res, view) => {
    const announcement = await service().getForAdmin(req.user, req.params.id)
    if (!announcement) return error(res, 404, '找不到這則公告。')
    return res.render(view, { announcement })
  }
  const persist = async (req, res, action) => {
    const { title, content, version, reason } = req.body ?? {}
    const input = { viewer: req.user, id: req.params.id, title, content, version, reason }
    const row = await service()[action](input)
    if (!row) return error(res, 409, '公告或表單已變更，或資料不合法。')
    return res.redirect(303, action === 'create' ? root : back(res))
  }
  return {
    index: adminOnly(async (req, res) => {
      const p = getPageOffset(req.query.page, pageSize)
      if (!p) return error(res, 400)
      const result = await service().listForAdmin(req.user, { offset: p.offset, limit: pageSize })
      if (!result) return error(res, 403)
      const pagination = getPagination({ page: p.page, pageSize, totalCount: result.count })
      const url = page => `${root}?page=${page}`
      if (p.page > pagination.totalPages) return res.redirect(url(pagination.totalPages))
      return res.render('admin/announcements/index', {
        announcements: result.rows.map((row, index) => ({ ...row, rowNumber: p.offset + index + 1 })),
        total: result.count, pageSize, ...getPaginationLinks(pagination, url)
      })
    }),
    createForm: adminOnly((req, res) => res.render('admin/announcements/create')),
    create: adminOnly((req, res) => persist(req, res, 'create')),
    detail: adminOnly((req, res) => read(req, res, 'admin/announcements/detail')),
    editForm: adminOnly((req, res) => read(req, res, 'admin/announcements/edit')),
    update: adminOnly((req, res) => persist(req, res, 'update')),
    remove: adminOnly((req, res) => persist(req, res, 'remove')),
    legacyList: adminOnly((req, res) => {
      const p = getPageOffset(req.query.page, pageSize)
      if (!p) return error(res, 400)
      return res.redirect(req.query.page === undefined ? root : `${root}?page=${p.page}`)
    })
  }
}
module.exports = { ...createAdminAnnouncementController(), createAdminAnnouncementController }
