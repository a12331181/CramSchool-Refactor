// 為教師及管理員提供共用的學生搜尋與分頁結果。

const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const responses = require('../constants/messages/studentDirectory')
const { STUDENT_DIRECTORY_PAGE_SIZE: DIRECTORY_PAGE_SIZE } = require('../constants/pagination')
const STUDENT_STATUS = require('../constants/studentStatus')

const studentService = require('../services/studentService')
const { resourceScope } = require('../policies/resourceScope')

const { readPositiveId } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')
const { getPageOffset, getPagination, getPaginationLinks } = require('../utils/pagination')

async function renderDirectory(req, res, manageStudents) {
  const listPage = getPageOffset(req.query.page, DIRECTORY_PAGE_SIZE)
  if (!listPage) return sendPageError(res, 400, responses.renderDirectoryInvalidPage)

  const courseId = req.query.courseId === undefined || req.query.courseId === '' ? undefined : req.query.courseId === 'none' && (manageStudents || isEffectiveAdmin(req.user)) ? 'none' : readPositiveId(req.query.courseId)
  if (courseId !== undefined && courseId !== 'none' && (!Number.isSafeInteger(courseId) || courseId < 1)) {
    return sendPageError(res, 400, responses.renderDirectoryInvalidCourse)
  }

  if (req.query.q !== undefined && (typeof req.query.q !== 'string' || req.query.q.length > 80)) {
    return sendPageError(res, 400, responses.renderDirectoryInvalid)
  }
  const status = req.query.status ?? 'active'
  if ((manageStudents || isEffectiveAdmin(req.user)) && !['all','active','left'].includes(status)) return sendPageError(res, 400, responses.renderDirectoryInvalid)
  const query = req.query.q?.trim() || ''
  const { page, offset } = listPage
  if (!manageStudents && isEffectiveAdmin(req.user)) {
    const params = new URLSearchParams({ page: String(page) })
    if (query) params.set('q', query)
    if ((manageStudents || isEffectiveAdmin(req.user)) && req.query.status !== undefined) params.set('status', status)
    if (courseId !== undefined) params.set('courseId', String(courseId))
    return res.redirect(302, `/admin/students?${params}`)
  }
  const directoryPath = manageStudents ? '/admin/students' : '/cramschool/students'
  const fetchPage = manageStudents ? studentService.getAdminStudentsPage : studentService.getStudentsPage
  const { rows, count, courses, totals, retainedMakeups = [] } = await fetchPage({ page, courseId, status: manageStudents ? status : undefined, query, pageSize: DIRECTORY_PAGE_SIZE, scope: manageStudents ? undefined : await resourceScope(req.user) })
  const statusCards = manageStudents ? [['all','全部',totals?.all],['active','在學',totals?.active],['left','離校',totals?.left]].map(([key,label,total])=>{
    const params = new URLSearchParams({status:key}); if(query)params.set('q',query); if(courseId!==undefined)params.set('courseId',String(courseId));
    return {label,total,selected:status===key,url:`${directoryPath}?${params}`}
  }) : []
  const pagination = getPagination({ page, pageSize: DIRECTORY_PAGE_SIZE, totalCount: count })
  const pageUrl = targetPage => {
    const params = new URLSearchParams({ page: String(targetPage) })
    if (query) params.set('q', query)
    if ((manageStudents || isEffectiveAdmin(req.user)) && req.query.status !== undefined) params.set('status', status)
    if (courseId !== undefined) params.set('courseId', String(courseId))
    return `${directoryPath}?${params}`
  }

  if (page > pagination.totalPages) return res.redirect(pageUrl(pagination.totalPages))

  return res.render('students/index', {
    layout: 'workspace',
    workspaceTitle: manageStudents ? '學生管理' : '學生名單',
    activeNav: manageStudents ? 'admin-students' : 'students',
    clearFilterUrl: manageStudents ? `${directoryPath}?status=${encodeURIComponent(status)}` : directoryPath,
    directoryPath, manageStudents, students: rows.map((student, index) => ({ ...student, rowNumber: offset + index + 1 })),
    retainedMakeups, status, statusCards, query, detailQuery: pageUrl(page).split('?')[1], courses, count,
    courseId: courseId ?? '', activeStatus: STUDENT_STATUS.ACTIVE, leftStatus: STUDENT_STATUS.LEFT,
    ...getPaginationLinks(pagination, pageUrl)
  })
}

module.exports = {
  getStudentListPage: (req, res) => renderDirectory(req, res, false),
  getAdminStudentListPage: (req, res) => renderDirectory(req, res, true)
}
