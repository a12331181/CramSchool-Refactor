const { returnUrl, navigationUrl } = require('../utils/workspaceNavigation')
// 處理學生選課與退選，回傳實際異動結果。

const responses = require('../constants/messages/enrollment')

const enrollmentService = require('../services/enrollmentService')

const { readPositiveId } = require('../utils/formNumbers')
const { sendPageError } = require('../utils/pageError')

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

    return res.render('admin/students/enrollment', result)
  },

  getAddEnrollmentPreview: async (req,res) => {
    const studentId=readPositiveId(req.params.studentId), courseId=readPositiveId(req.params.courseId)
    if (!studentId || !courseId) return sendPageError(res,400)
    const result=await enrollmentService.getAddEnrollmentPreview(studentId,courseId)
    if (!result) return sendPageError(res,409,'學生或課程狀態已變更，請重新確認選課。')
    return res.render('admin/students/enrollment-add',result)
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

    const { allowed, created, reason, conflicts } = await enrollmentService.addEnrollment({
      studentId,
      courseId
    })
    
    if (!allowed) {
      const errorMessages = responses.addEnrollmentErrors

      req.flash(
        'error_messages',
        (errorMessages[reason] ?? responses.addEnrollmentUnavailableCourse) + (conflicts?.length ? `：${conflicts.map(c=>`${c.course} ${c.start}–${c.end}（候選 ${c.requested}）`).join("；")}` : "")
      )

      const redirectUrl = reason === 'STUDENT_UNAVAILABLE'
        ? '/admin/students'
        : `/admin/students/${studentId}/enrolls`
      
      return res.redirect(returnUrl(res.locals.workspaceNav, redirectUrl))
    }

    req.flash(
      'success_messages',
      created ? responses.addEnrollmentSavedCourse : responses.addEnrollmentUnchangedStudentCourse
    )

    return res.redirect(
      navigationUrl(res.locals.workspaceNav, `/admin/students/${studentId}/enrolls`)
    )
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

    const { removed, reason } = await enrollmentService.removeEnrollment({
      studentId,
      courseId,
      enrollmentId
    })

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
        : navigationUrl(res.locals.workspaceNav, `/admin/students/${studentId}/enrolls`)
    )
  },
}

module.exports = enrollmentController
