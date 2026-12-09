const { returnUrl, navigationUrl } = require('../utils/workspaceNavigation')
// 管理課程基本資料、計費方式及開關課狀態。

const { COURSE_TIMES, COURSE_TYPES, MAX_COURSE_PRICE } = require('../constants/courseOptions')
const responses = require('../constants/messages/adminCourse')
const { DIRECTORY_PAGE_SIZE } = require('../constants/pagination')
const { listPrefixes } = require('../services/coursePrefixService')

const courseService = require('../services/courseService')
const {runBatchReenrollment, REENROLL_BATCH_LIMIT}=require('../services/enrollmentService')

const { readUnsignedInteger, readPositiveId } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')
const { getPageOffset, getPagination, getPaginationLinks } = require('../utils/pagination')

const COURSE_SETTINGS_MESSAGES = responses.courseSettings

function readCourseSettings(body) {
  return {
    time: body.time,
    type: body.type,
    price: readUnsignedInteger(body.price),
    changedTypePrice: readUnsignedInteger(body.changedTypePrice),
    teacherId: readUnsignedInteger(body.teacherId)
  }
}

const adminCourseController = {
// 課程相關程式碼
  getCourseListPage: async (req, res) => {
    const listPage = getPageOffset(req.query.page, DIRECTORY_PAGE_SIZE)
    if (!listPage) {
      return sendPageError(res, 400, responses.getCourseListPageInvalidPage)
    }
    const { page } = listPage

    const result = await courseService.getAdminCoursesPage({
      page,
      pageSize: DIRECTORY_PAGE_SIZE
    })

    const pagination = getPagination({
      page,
      pageSize: DIRECTORY_PAGE_SIZE,
      totalCount: result.count
    })

    const pageUrl = targetPage => `/admin/courses?page=${targetPage}`

    if (page > pagination.totalPages) {
      return res.redirect(pageUrl(pagination.totalPages))
    }

    return res.render('admin/courses/index', {
      courses: result.rows.map((course, index) => ({ ...course, rowNumber: listPage.offset + index + 1 })),
      ...getPaginationLinks(pagination, pageUrl)
    })
  },

  getCreateCoursePage: async (req, res) => {
    const formData = await courseService.getCourseFormData()

    const typeList = Object.values(COURSE_TYPES).map(type => ({
      type
    }))

    const timeList = Object.values(COURSE_TIMES).map(time => ({
      time
    }))
    return res.render('admin/courses/form', {
      teachers: formData.teachers,
      prefixes: (await listPrefixes()).filter(prefix => prefix.isActive),
      typeList,
      timeList,
      maxPrice: MAX_COURSE_PRICE
    })
  },

  createCourse: async (req, res) => {
    const body = req.body ?? {}
    const coursePrefix = body.coursePrefix

    const result = await courseService.createCourse({
      name: body.name,
      coursePrefix,
      ...readCourseSettings(body)
    })

    if (!result.created) {
      const errorMessages = responses.createCourseErrors

      const status = result.reason === 'COURSE_NUMBER_EXHAUSTED' ? 409 : 400
      return sendPageError(res, status, errorMessages[result.reason] ?? responses.createCourseInvalidCourseProfile)
    }

    req.flash('success_messages', responses.createCourseSavedCourse(result.courseNo))
    return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/courses'))
  },

  getEditCoursePage: async (req, res) => {
    const courseId = Number(req.params.courseId)

    if (!Number.isSafeInteger(courseId) || courseId < 1) {
      return sendPageError(res, 400, responses.getEditCoursePageInvalidCourse)
    }

    const result = await courseService.getCourseEditData(courseId)

    if (!result) {
      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/courses'))
    }

    const typeList = Object.values(COURSE_TYPES).map(type => ({
      type
    }))

    const timeList = Object.values(COURSE_TIMES).map(time => ({
      time
    }))

    return res.render('admin/courses/form', {
      course: result.course,
      teachers: result.teachers,
      typeList,
      timeList,
      maxPrice: MAX_COURSE_PRICE
    })
  },

  updateCourse: async (req, res) => {
    const courseId = Number(req.params.courseId)

    if (!Number.isSafeInteger(courseId) || courseId < 1) {
      return sendPageError(res, 400, responses.updateCourseInvalidCourse)
    }

    const body = req.body ?? {}

    const result = await courseService.updateCourse(courseId, readCourseSettings(body))

    if (!result.ok) {
      if (Object.hasOwn(COURSE_SETTINGS_MESSAGES, result.code)) {
        return sendPageError(res, 400, COURSE_SETTINGS_MESSAGES[result.code])
      }

      const errorMessages = responses.updateCourseErrors

      req.flash(
        'error_messages',
        errorMessages[result.code] ?? responses.updateCourseUnavailableCourse
      )

      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/courses'))
    }

    req.flash('success_messages', responses.updateCourseSavedCourse)
    return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/courses'))
  },

  deleteCourse: async (req, res) => {
    const courseId = Number(req.params.courseId)

    if (!Number.isSafeInteger(courseId) || courseId < 1) {
      return sendPageError(res, 400, responses.deleteCourseInvalidCourse)
    }

    const result = await courseService.deleteCourse(courseId)

    if (!result.ok) {
      const errorMessages = responses.deleteCourseErrors

      req.flash(
        'error_messages',
        errorMessages[result.code] ?? responses.deleteCourseUnavailableCourse
      )

      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/courses'))
    }

    req.flash('success_messages', responses.deleteCourseSavedCourse)
    return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/courses'))
  },

  closeCourse: async (req, res) => {
    const courseId = Number(req.params.courseId)

    if (!Number.isSafeInteger(courseId) || courseId < 1) {
      return sendPageError(res, 400, responses.closeCourseInvalidCourse)
    }

    const result = await courseService.setCourseActive(
      courseId,
      false, {actorId:req.user.id,actorSessionVersion:req.user.sessionVersion,reason:req.body?.reason,draftKey:req.body?.draftKey}
    )

    if (!result.ok) {
      if(result.code==='CLOSE_CONFIRMATION_REQUIRED')return res.status(409).render('admin/courses/close-confirm',{courseId,course:result.course,reason:req.body?.reason,drafts:result.drafts.map(([id,version])=>({id,version})),enrollments:result.enrollments,enrollmentCount:result.enrollments.length,draftKey:result.key,workspaceTitle:'關課影響確認'})
      req.flash('error_messages', responses.courseLifecycleErrors[result.code] || responses.closeCourseNotFoundCourseProfile)
      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/courses'))
    }

    req.flash(
      'success_messages',
      result.changed
        ? responses.closeCourseSavedCourse
        : responses.closeCourseUnchangedCourseStatus
    )

    return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/courses'))
  },

  getReenrollmentPage: async (req,res) => {
    const courseId=Number(req.params.courseId)
    if(!Number.isSafeInteger(courseId)||courseId<1)return sendPageError(res,400,responses.openCourseInvalidCourse)
    const result=await courseService.getCourseReenrollmentCandidates(courseId,{actorId:req.user.id,actorSessionVersion:req.user.sessionVersion})
    if(!result.ok)return sendPageError(res,result.code==='FORBIDDEN'?403:result.code==='COURSE_NOT_FOUND'?404:409,'無法取得歷史學生名單，請確認課程狀態及管理權限。')
    res.set('Cache-Control','no-store')
    return res.render('admin/courses/reenroll',{...result,batchLimit:REENROLL_BATCH_LIMIT})
  },

  batchReenrollment: async (req,res) => {
    const courseId=readPositiveId(req.params.courseId)
    const raw=req.body?.studentIds
    const studentIds=(Array.isArray(raw)?raw:[raw]).map(readPositiveId)
    const write=req.body?.action==='confirm'
    if(!write&&req.body?.action!=='preview')return sendPageError(res,400,'無效的批次操作。')
    const result=await runBatchReenrollment({courseId,studentIds,confirmation:req.body?.confirmation},{actorId:req.user.id,actorSessionVersion:req.user.sessionVersion},write)
    res.set('Cache-Control','no-store')
    if(result.preview){
      const messages={STUDENT_UNAVAILABLE:'學生不存在或不在學',COURSE_UNAVAILABLE:'課程不存在或已關閉',ALREADY_ENROLLED:'目前已修課',ENROLLMENT_HISTORY_REQUIRES_REVIEW:'修課資料待核對',HISTORY_REQUIRED:'缺少合法已結束修課歷史'}
      return res.status(result.ok?200:409).render('admin/courses/reenroll-confirm',{...result.preview,rows:result.preview.rows.map(r=>({...r,reasonText:messages[r.reason]||(!r.allowed?'衝堂或相關資料待核對':'可加入')})),formError:result.code==='STALE_PREVIEW'?'資料已異動，請重新核對整批內容。':result.code==='BATCH_BLOCKED'?'本批未建立任何選課，請返回重新選取。':'',workspaceTitle:'批次重新選課確認'})
    }
    if(!result.ok)return sendPageError(res,result.code==='FORBIDDEN'?403:400,'批次選取不合法，請選取1至20位不同的歷史學生。')
    req.flash('success_messages',`已重新選課 ${result.created} 位學生。`)
    return res.redirect(303,`/admin/courses/${courseId}/reenroll`)
  },

  openCourse: async (req, res) => {
    const courseId = Number(req.params.courseId)

    if (!Number.isSafeInteger(courseId) || courseId < 1) {
      return sendPageError(res, 400, responses.openCourseInvalidCourse)
    }

    const result = await courseService.setCourseActive(
      courseId,
      true, {actorId:req.user.id,actorSessionVersion:req.user.sessionVersion,reason:req.body?.reason}
    )

    if (!result.ok) {
      req.flash('error_messages', responses.courseLifecycleErrors[result.code] || responses.openCourseNotFoundCourseProfile)
      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/courses'))
    }

    req.flash(
      'success_messages',
      result.changed
        ? responses.openCourseSavedCourse
        : responses.openCourseUnchangedCourseStatus
    )

    return res.redirect(303, navigationUrl(res.locals.workspaceNav, `/admin/courses/${courseId}/reenroll`))
  },
}

module.exports = adminCourseController
