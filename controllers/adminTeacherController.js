const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const { PAY_LABELS } = require('../services/employeeDirectoryMetadata')
const { LABELS: WORK_LABELS } = require('../constants/workPolicy')
const { returnUrl } = require('../utils/workspaceNavigation')
// 顯示與更新教師的人事資料。

const responses = require('../constants/messages/adminTeacher')
const { DIRECTORY_PAGE_SIZE } = require('../constants/pagination')
const { SEX_OPTIONS, TEACHER_STATUS_OPTIONS } = require('../constants/profileOptions')
const TEACHER_STATUS = require('../constants/teacherStatus')

const teacherService = require('../services/teacherService')

const { sendPageError } = require('../utils/pageError')
const { getPageOffset, getPagination, getPaginationLinks } = require('../utils/pagination')

const adminTeacherController = {
  getTeacherListPage: async (req, res) => {
    if (!isEffectiveAdmin(req.user)) return sendPageError(res, 403)
    const q = req.query.q ?? '', payKind = req.query.payKind ?? '', workMode = req.query.workMode ?? ''
    if (typeof q !== 'string' || q.length > 80 || /[\x00-\x1f\x7f]/.test(q) || typeof payKind !== 'string' || (payKind && !Object.hasOwn(PAY_LABELS,payKind)) || typeof workMode !== 'string' || (workMode && !Object.hasOwn(WORK_LABELS,workMode))) return sendPageError(res,400,'員工篩選條件無效。')
    const listPage = getPageOffset(req.query.page, DIRECTORY_PAGE_SIZE)
    if (!listPage) return sendPageError(res, 400, responses.getTeacherListPageInvalidPage)
    const { page, offset } = listPage
    const status = req.query.status
      ? Number(req.query.status)
      : undefined

    if (
      status !== undefined &&
      !Object.values(TEACHER_STATUS).includes(status)
    ) {
      return sendPageError(res, 400, responses.getTeacherListPageInvalidTeacherStatus)
    }

    const result = await teacherService.getTeachersPage({
      page,
      pageSize: DIRECTORY_PAGE_SIZE,
      status, q: q.trim(), payKind, workMode
    })

    const pagination = getPagination({
      page,
      pageSize: DIRECTORY_PAGE_SIZE,
      totalCount: result.count
    })

    const pageUrl = targetPage => {
      const queryParams = new URLSearchParams({ page: String(targetPage) })
      if (status !== undefined) {
        queryParams.set('status', String(status))
      }
      if (q.trim()) queryParams.set('q',q.trim())
      if (payKind) queryParams.set('payKind',payKind)
      if (workMode) queryParams.set('workMode',workMode)
      return `/admin/teachers?${queryParams.toString()}`
    }

    if (page > pagination.totalPages) {
      return res.redirect(pageUrl(pagination.totalPages))
    }

    return res.render('admin/teachers/index', {
      teachers: result.rows.map((row,index)=>({...row,rowNumber:offset+index+1})),
      q: q.trim(), payKind, workMode, count: result.count,
      payOptions: Object.entries(PAY_LABELS).map(([value,label])=>({value,label})),
      workOptions: Object.entries(WORK_LABELS).map(([value,label])=>({value,label})),
      status: status ?? '',
      statusList: TEACHER_STATUS_OPTIONS,
      ...getPaginationLinks(pagination, pageUrl)
    })
  },

  getTeacherDetailsPage: async (req, res) => {
    const teacherId = Number(req.params.teacherId)

    if (!Number.isSafeInteger(teacherId) || teacherId < 1) {
      return sendPageError(res, 400, responses.getTeacherDetailsPageInvalidTeacher)
    }

    const teacher = await teacherService.getTeacherDetails(teacherId)

    if (!teacher) {
      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/teachers'))
    }

    res.set('Cache-Control','no-store')
    return res.render('admin/teachers/detail', {
      employeeTab:'profile', teacher
    })
  },

  getEditTeacherPage: async (req, res) => {
    const teacherId = Number(req.params.teacherId)

    if (!Number.isSafeInteger(teacherId) || teacherId < 1) {
      return sendPageError(res, 400, responses.getEditTeacherPageInvalidTeacher)
    }

    const teacher = await teacherService.getTeacherDetails(teacherId)

    if (!teacher) {
      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/teachers'))
    }

    return res.render('admin/teachers/edit', {
      teacher,
      sexList: SEX_OPTIONS,
      statusList: TEACHER_STATUS_OPTIONS
    })
  },

  updateTeacher: async (req, res) => {
    const teacherId = Number(req.params.teacherId)

    if (!Number.isSafeInteger(teacherId) || teacherId < 1) {
      return sendPageError(res, 400, responses.updateTeacherInvalidTeacher)
    }

    const body = req.body ?? {}

    const result = await teacherService.updateTeacher(teacherId, {
      name: body.name,
      sex: body.sex,
      birth: body.birth,
      phone: body.phone,
      address: body.address,
      education: body.education,
      school: body.school,
      status: Number(body.status)
    }, { actorId: req.user.id, reason: body.reason })

    if (!result.updated) {
      if (result.reason === 'FORBIDDEN') return sendPageError(res, 403)
      if (result.reason === 'LAST_ADMIN') return sendPageError(res, 409, '不可停用最後一位有效管理員。')
      if (result.reason === 'REASON_REQUIRED') return sendPageError(res, 400, '變更教師人事狀態須填寫原因（最多255字）。')
      if (result.reason === 'INVALID_STATUS') {
        return sendPageError(res, 400, responses.updateTeacherInvalidTeacherStatus)
      }

      req.flash('error_messages', responses.updateTeacherNotFoundTeacherProfile)
      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/teachers'))
    }

    req.flash('success_messages', responses.updateTeacherSavedTeacherProfile)
    return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/teachers'))
  },
}

module.exports = adminTeacherController
