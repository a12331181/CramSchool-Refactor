const { navigationUrl, paginationUrl, returnUrl } = require('../utils/workspaceNavigation')
// 顯示與維護教師日誌，並核對日期、附件及刪除權限。

const responses = require('../constants/messages/diary')
const { SCHOOL_RECORDS_PAGE_SIZE, DIRECTORY_PAGE_SIZE } = require('../constants/pagination')

const diaryService = require('../services/diaryService')
const { validateUploads, recordContents } = require('../services/recordAttachmentService')

const { readPositiveId } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')
const { getPagination, getPaginationLinks, getPageOffset } = require('../utils/pagination')

const diaryController = {
  getDiaryListPage: async (req, res) => {
    const listPage = getPageOffset(req.query.page, DIRECTORY_PAGE_SIZE)
    const q = req.query.q ?? ''
    const status = req.query.status ?? 'all'
    if (!listPage || typeof q !== 'string' || q.length > 80 || !['all','active','closed'].includes(status)) return sendPageError(res,400,'查詢條件無效')
    const { page, offset } = listPage
    const courses = await diaryService.getDiaryCourseDirectory({ offset, limit: DIRECTORY_PAGE_SIZE, viewer: req.user, q:q.trim(), status })
    const pagination = getPagination({ page, pageSize: DIRECTORY_PAGE_SIZE, totalCount: courses.count })
    const pageUrl = targetPage => '/cramschool/diaries?' + new URLSearchParams({page:targetPage,q:q.trim(),status})
    if (page > pagination.totalPages) return res.redirect(paginationUrl(res.locals.workspaceNav, pageUrl(pagination.totalPages)))
    return res.render('school/diaries/index', {
      courses: courses.rows.map((record, index) => ({ ...record, rowNumber: offset + index + 1 })),
      q:q.trim(),statusActive:status==='active',statusClosed:status==='closed',totalCount:courses.count, firstRow:courses.count?offset+1:0,lastRow:Math.min(offset+courses.rows.length,courses.count),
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
    const { calendarId, subject, content } = req.body ?? {}
    if (![calendarId, subject, content].every(value => typeof value === 'string' && value.trim()) ||
        subject.length > 40 || Buffer.byteLength(content) > 60_000 || !Number.isSafeInteger(readPositiveId(calendarId))) {
      return sendPageError(res, 400, responses.createDiaryInvalidDateContent)
    }
    const attachments = await validateUploads(req.files)
    if (!attachments) return sendPageError(res, 400, responses.createDiaryMessageAttachment)
    const created = await diaryService.createDiary({ courseId, viewer: req.user, calendarId, subject, content, attachments, richText: req.body.format === 'simple' })
    req.flash(
      created ? 'success_messages' : 'error_messages',
      created ? responses.createDiarySavedTeacherDiary : responses.createDiaryNotFoundTeacherCourseProfile
    )
    return res.redirect(303, created ? navigationUrl(res.locals.workspaceNav, `/cramschool/courses/${courseId}/diaries/${created.id}`) : returnUrl(res.locals.workspaceNav, `/cramschool/courses/${courseId}/diaries`))
  },

  getEditDiaryPage: async (req,res) => {
    const diary=await diaryService.getDiaryDetails({...req.params,viewer:req.user})
    if(!diary?.canEdit)return sendPageError(res,404)
    return res.render('school/diaries/edit',{diary,course:diary.course,editing:true,...await recordContents(diary,'diary',`/cramschool/courses/${diary.CourseId}/diaries/${diary.id}`)})
  },
  authorizeDiaryEdit: async(req,res,next)=>{
    const diary=await diaryService.getDiaryDetails({...req.params,viewer:req.user})
    if(!diary?.canEdit)return sendPageError(res,404)
    return next()
  },
  updateDiary: async(req,res)=>{
    const attachments=await validateUploads(req.files)
    if(!attachments)return sendPageError(res,400)
    const {subject,content,version,replace,removedAttachmentIds,format}=req.body??{}
    const diary=await diaryService.updateDiary({...req.params,viewer:req.user,subject,content,version,removedAttachmentIds,replace:replace==='1',richText:format==='simple',attachments})
    if(!diary)return sendPageError(res,409,'日誌或場次狀態已變更，或附件不合法。')
    return res.redirect(303,navigationUrl(res.locals.workspaceNav,`/cramschool/courses/${diary.CourseId}/diaries/${diary.id}`))
  },
  deleteDiary: async(req,res)=>{
    if(!req.params.courseId)return sendPageError(res,404)
    if(!await diaryService.deleteDiary({...req.params,viewer:req.user,version:req.body?.version}))return sendPageError(res,409)
    return res.redirect(303,returnUrl(res.locals.workspaceNav,`/cramschool/courses/${req.params.courseId}/diaries`))
  }
}
module.exports = diaryController
