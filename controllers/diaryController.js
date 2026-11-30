const { navigationUrl, paginationUrl } = require('../utils/workspaceNavigation')
// 顯示與維護教師日誌，並核對日期、附件及刪除權限。

const responses = require('../constants/messages/diary')
const { SCHOOL_RECORDS_PAGE_SIZE } = require('../constants/pagination')

const diaryService = require('../services/diaryService')
const { validateUploads, recordContents } = require('../services/recordAttachmentService')

const { readPositiveId } = require('../utils/formNumbers')
const { isTaipeiDateKey } = require('../utils/date')
const { sendPageError } = require('../utils/pageError')
const { getPagination, getPaginationLinks, getPageOffset } = require('../utils/pagination')

const diaryController = {
  getDiaryListPage: async (req, res) => {
    const listPage = getPageOffset(req.query.page, SCHOOL_RECORDS_PAGE_SIZE)
    if (!listPage) {
      return sendPageError(res, 400, responses.getDiaryListPageInvalidPage)
    }
    const { page, offset } = listPage

    const diaries = await diaryService.getDiariesPage({ offset, limit: SCHOOL_RECORDS_PAGE_SIZE, viewer: req.user })

    const pagination = getPagination({ page, pageSize: SCHOOL_RECORDS_PAGE_SIZE, totalCount: diaries.count })
    const pageUrl = targetPage => `/cramschool/diaries?page=${targetPage}`

    if (page > pagination.totalPages) {
      return res.redirect(paginationUrl(res.locals.workspaceNav, pageUrl(pagination.totalPages)))
    }

    return res.render('school/diaries/index', {
      diaries: diaries.rows.map((record, index) => ({ ...record, rowNumber: offset + index + 1 })),
      ...getPaginationLinks(pagination, pageUrl)
    })
  },

  getCourseDiariesPage: async (req, res) => {
    const courseId = readPositiveId(req.params.courseId)
    if (!Number.isSafeInteger(courseId) || courseId < 1) {
      return sendPageError(res, 400, responses.getCourseDiariesPageInvalidCourse)
    }

    const listPage = getPageOffset(req.query.page, SCHOOL_RECORDS_PAGE_SIZE)
    if (!listPage) {
      return sendPageError(res, 400, responses.getCourseDiariesPageInvalidPage)
    }
    const { page, offset } = listPage

    const result = await diaryService.getCourseDiariesPage({ courseId, offset, limit: SCHOOL_RECORDS_PAGE_SIZE, viewer: req.user })
    if (!result) return sendPageError(res, 404)
    const { course, diaries, canCreate } = result

    const pagination = getPagination({ page, pageSize: SCHOOL_RECORDS_PAGE_SIZE, totalCount: diaries.count })
    const pageUrl = targetPage => `/cramschool/courses/${courseId}/diaries?page=${targetPage}`

    if (page > pagination.totalPages) {
      return res.redirect(paginationUrl(res.locals.workspaceNav, pageUrl(pagination.totalPages)))
    }

    return res.render('school/diaries/course-list', {
      diaries: diaries.rows.map((record, index) => ({ ...record, rowNumber: offset + index + 1 })),
      course, canCreate,
      isDiaryNotExist: diaries.count === 0,
      ...getPaginationLinks(pagination, pageUrl)
    })
  },

  getDiaryDetailsPage: async (req, res) => {
    const { courseId, diaryId } = req.params
    const diary = await diaryService.getDiaryDetails({ courseId, diaryId, viewer: req.user })
    if (!diary) return sendPageError(res, 404)

    return res.render('school/diaries/detail', { diary, ...await recordContents(diary, 'diary', req.baseUrl + req.path) })
  },

  getCreateDiaryPage: async (req, res) => {
    const course = await diaryService.getCreateDiaryFormData({ courseId: req.params.courseId, viewer: req.user })
    if (!course) return sendPageError(res, 404)

    return res.render('school/diaries/create', { course })
  },

  authorizeDiaryCreate: async (req, res, next) => {
    const course = await diaryService.getCreateDiaryFormData({ courseId: req.params.courseId, viewer: req.user })
    if (!course) return sendPageError(res, 404)
    return next()
  },

  createDiary: async (req, res) => {
    const courseId = req.params.courseId
    const { date, subject, content } = req.body ?? {}
    if (![date, subject, content].every(value => typeof value === 'string' && value.trim()) ||
        subject.length > 40 || Buffer.byteLength(content) > 60_000 || !isTaipeiDateKey(date)) {
      return sendPageError(res, 400, responses.createDiaryInvalidDateContent)
    }
    const attachments = await validateUploads(req.files)
    if (!attachments) return sendPageError(res, 400, responses.createDiaryMessageAttachment)
    const created = await diaryService.createDiary({ courseId, viewer: req.user, date, subject, content, attachments, richText: req.body.format === 'simple' })
    req.flash(
      created ? 'success_messages' : 'error_messages',
      created ? responses.createDiarySavedTeacherDiary : responses.createDiaryNotFoundTeacherCourseProfile
    )
    return res.redirect(303, created ? navigationUrl(res.locals.workspaceNav, `/cramschool/courses/${courseId}/diaries/${created.id}`) : '/cramschool/courses')
  },

  // 無場次關聯的歷史日誌先保留唯讀，不允許任意實體刪除。
  deleteDiary: (req, res) => sendPageError(res, 403, '舊格式日誌暫時不可刪除。')
}

module.exports = diaryController
