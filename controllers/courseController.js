const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const { sessionContent } = require('../utils/sessionKind')
// 提供課程目錄、課堂行事曆與學生名單頁面。

const COURSE_SESSION_STATUS_LABELS = require('../constants/courseSessionStatusLabels')
const responses = require('../constants/messages/course')
const { DIRECTORY_PAGE_SIZE } = require('../constants/pagination')

const calendarService = require('../services/calendarService')
const courseService = require('../services/courseService')
const { resourceScope } = require('../policies/resourceScope')

const { formatTaipeiDateTime, getTaipeiMonthRange } = require('../utils/date')
const { readPositiveId } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')
const { getPageOffset, getPagination, getPaginationLinks } = require('../utils/pagination')
const { paginationUrl } = require('../utils/workspaceNavigation')

const courseController = {
  getCourseListPage: async (req, res) => {
    const pageSize = DIRECTORY_PAGE_SIZE
    const listPage = getPageOffset(req.query.page, pageSize)
    if (!listPage) return sendPageError(res, 400, responses.getCourseListPageInvalidPage)

    const { page, offset } = listPage
    if (isEffectiveAdmin(req.user)) return res.redirect(302, `/admin/courses?page=${page}`)
    const { courses, count } = await courseService.getCourseDirectoryPage({
      limit: pageSize, offset, scope: await resourceScope(req.user)
    })
    const pagination = getPagination({ page, pageSize, totalCount: count })
    const pageUrl = targetPage => `/cramschool/courses?page=${targetPage}`
    if (page > pagination.totalPages) return res.redirect(pageUrl(pagination.totalPages))

    return res.render('courses/index', {
      courses,
      isAdmin: req.user.isAdmin,
      totalCount: count,
      ...getPaginationLinks(pagination, pageUrl)
    })
  },

  getCourseCalendarPage: async (req, res) => {
    const courseId = readPositiveId(req.params.courseId)

    if (!Number.isSafeInteger(courseId) || courseId < 1) {
      return sendPageError(res, 400, responses.getCourseCalendarPageInvalidCourse)
    }

    const month = req.query.month ?? ''
    const history = req.query.history === '1'
    const pageSize = DIRECTORY_PAGE_SIZE, position = getPageOffset(req.query.page,pageSize)
    if (!position || (month !== '' && !getTaipeiMonthRange(month)) || (req.query.history !== undefined && !['0','1'].includes(req.query.history))) return sendPageError(res,400,'月份、頁次或歷史篩選無效')
    const result = await calendarService.getCourseCalendarData(courseId, await resourceScope(req.user), {month,history,page:position.page,pageSize})

    if (!result) {
      return sendPageError(res, 404)
    }

    const { course, sessions } = result
    const pagination = getPagination({page:position.page,pageSize,totalCount:result.count})
    const pageUrl = page => `/cramschool/courses/${courseId}/calendar?` + new URLSearchParams({page,...(month&&{month}),...(history&&{history:1})})
    if (position.page > pagination.totalPages) return res.redirect(paginationUrl(res.locals?.workspaceNav, pageUrl(pagination.totalPages)))

    return res.render('courses/calendar', {
      course, month, history, canViewHistory:result.canViewHistory, ...getPaginationLinks(pagination,pageUrl),
      sessions: sessions.map(session => ({
        startAtText: formatTaipeiDateTime(session.startAt) ?? session.date ?? '待核對',
        endAtText: formatTaipeiDateTime(session.endAt) ?? '待核對',
        statusText: COURSE_SESSION_STATUS_LABELS[session.status] ?? '待核對',
        content: sessionContent(session)
      }))
    })
  },

  getCourseStudentsPage: async (req, res) => {
    const courseId = readPositiveId(req.params.courseId)
    if (!Number.isSafeInteger(courseId) || courseId < 1) {
      return sendPageError(res, 400, responses.getCourseStudentsPageInvalidCourse)
    }

    const result = await courseService.getCourseEnrolledStudents(courseId, await resourceScope(req.user))
    if (!result) return sendPageError(res, 404)

    return res.render('courses/students', result)
  }
}

module.exports = courseController
