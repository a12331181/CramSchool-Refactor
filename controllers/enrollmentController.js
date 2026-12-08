const { returnUrl, navigationUrl } = require('../utils/workspaceNavigation')
// 處理學生選課與退選，回傳實際異動結果。

const responses = require('../constants/messages/enrollment')

const enrollmentService = require('../services/enrollmentService')

const { readPositiveId } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')

const actorIdentity=req=>({actorId:req.user.id,actorSessionVersion:req.user.sessionVersion})
const enrollmentController = {
  getEnrollmentPage: async (req, res) => {
    const studentId = readPositiveId(req.params.studentId)

    if (!Number.isSafeInteger(studentId) || studentId < 1) {
      return sendPageError(res, 400, responses.getEnrollmentPageInvalidStudent)
    }

    const result = await enrollmentService.getEnrollmentPage(studentId)

    if (!result) {
      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/students'))
    }

    return res.render('admin/students/enrollment', { ...result, availableCourses:result.courses.filter(c=>c.isActive&&!c.isEnrolled&&!c.requiresReview), existingCourses:result.courses.filter(c=>c.isEnrolled||c.requiresReview) })
  },

  getAddEnrollmentPreview: async (req,res) => {
    const studentId=readPositiveId(req.params.studentId), courseId=readPositiveId(req.params.courseId)
    if (!studentId || !courseId) return sendPageError(res,400)
    const result=await enrollmentService.getAddEnrollmentPreview(studentId,courseId,actorIdentity(req))
    if(result.reason==='FORBIDDEN')return sendPageError(res,403)
    if (!result.ok) return sendPageError(res,409,'學生或課程狀態已變更，請重新確認選課。')
    return res.render('admin/students/enrollment-add',{...result.preview,fromHistory:req.query?.fromHistory==='1'})
  },

  addEnrollment: async (req, res) => {
    const studentId = readPositiveId(req.params.studentId)
    const courseId = readPositiveId(req.params.courseId)
    if (
      !Number.isSafeInteger(studentId) ||
      studentId < 1 ||
      !Number.isSafeInteger(courseId) ||
      courseId < 1
    ) {
      return sendPageError(res, 400, responses.addEnrollmentInvalidStudentCourse)
    }

    const { allowed, created, reason, conflicts, preview } = await enrollmentService.addEnrollment({
      studentId,
      courseId, confirmation:req.body?.confirmation
    },actorIdentity(req))
    
    if (!allowed) {
      if(reason==='FORBIDDEN')return sendPageError(res,403)
      if(reason==='STALE_PREVIEW')return res.status(409).render('admin/students/enrollment-add',{...preview,fromHistory:req.body?.fromHistory==='1',formError:'學生、價格或排課資料已變更，請重新核對後提交。'})
      const errorMessages = responses.addEnrollmentErrors

      req.flash(
        'error_messages',
        (errorMessages[reason] ?? responses.addEnrollmentUnavailableCourse) + (conflicts?.length ? `：${conflicts.map(c=>`${c.course} ${c.start}–${c.end}（候選 ${c.requested}）`).join("；")}` : "")
      )

      if(req.body?.fromHistory==='1')return res.redirect(303,`/admin/courses/${courseId}/reenroll`)
      const redirectUrl = reason === 'STUDENT_UNAVAILABLE'
        ? '/admin/students'
        : `/admin/students/${studentId}/enrolls`
      
      return res.redirect(returnUrl(res.locals.workspaceNav, redirectUrl))
    }

    req.flash(
      'success_messages',
      created ? responses.addEnrollmentSavedCourse : responses.addEnrollmentUnchangedStudentCourse
    )

    if(req.body?.fromHistory==='1')return res.redirect(303,`/admin/courses/${courseId}/reenroll`)
    return res.redirect(
      navigationUrl(res.locals.workspaceNav, `/admin/students/${studentId}?tab=courses`)
    )
  },

  getWithdrawalPreview: async (req,res) => {
    const studentId=readPositiveId(req.params.studentId),courseId=readPositiveId(req.params.courseId),enrollmentId=readPositiveId(req.params.enrollmentId)
    if(!studentId||!courseId||!enrollmentId)return sendPageError(res,400)
    const result=await enrollmentService.getWithdrawalPreview({studentId,courseId,enrollmentId},actorIdentity(req))
    if(result.reason==='FORBIDDEN')return sendPageError(res,403)
    if(!result.ok)return sendPageError(res,409,responses.removeEnrollmentErrors[result.reason]||responses.removeEnrollmentUnavailableCourseEnrollment)
    return res.render('admin/students/enrollment-withdraw',result.preview)
  },

  removeEnrollment: async (req, res) => {
    const studentId = readPositiveId(req.params.studentId)
    const courseId = readPositiveId(req.params.courseId)
    const enrollmentId = readPositiveId(req.body?.enrollmentId)
    if (
      !Number.isSafeInteger(studentId) ||
      studentId < 1 ||
      !Number.isSafeInteger(courseId) ||
      courseId < 1
    ) {
      return sendPageError(res, 400, responses.removeEnrollmentInvalidStudentCourse)
    }

    if (!Number.isSafeInteger(enrollmentId) || enrollmentId < 1) {
      return sendPageError(res, 400, responses.removeEnrollmentInvalidEnrollment)
    }

    const { removed, reason, preview, lastCourse } = await enrollmentService.removeEnrollment({
      studentId,courseId,enrollmentId,confirmation:req.body?.confirmation,reason:req.body?.reason,confirmed:req.body?.confirmed
    },actorIdentity(req))
    if(reason==='FORBIDDEN')return sendPageError(res,403)
    if(reason==='STALE_PREVIEW')return res.status(409).render('admin/students/enrollment-withdraw',{...preview,fromHistory:req.body?.fromHistory==='1',formError:'課堂、補課或帳務等資料已變更，請重新核對後提交。',reasonValue:req.body?.reason})
    if(reason==='CONFIRMATION_REQUIRED')return sendPageError(res,400,'請先核對退選影響，並填寫原因及確認。')
    if(removed&&lastCourse){
      req.flash('success_messages','已退選最後一門課程，目前保留在學狀態。請確認是否另行辦理離校。')
      return res.redirect(navigationUrl(res.locals.workspaceNav,`/admin/students/${studentId}`))
    }

    const errorMessages = responses.removeEnrollmentErrors

    req.flash(
      removed ? 'success_messages' : 'error_messages',
      removed
        ? responses.removeEnrollmentSavedRecordEnrollment
        : errorMessages[reason] ?? responses.removeEnrollmentUnavailableCourseEnrollment
    )

    return res.redirect(
      reason === 'STUDENT_UNAVAILABLE'
        ? returnUrl(res.locals.workspaceNav, '/admin/students')
        : navigationUrl(res.locals.workspaceNav, removed ? `/admin/students/${studentId}?tab=courses` : `/admin/students/${studentId}/enrolls`)
    )
  },
}

module.exports = enrollmentController
