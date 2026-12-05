const { returnUrl, navigationUrl } = require('../utils/workspaceNavigation')
// 處理管理端學生資料、在學狀態及選課頁面。

const STUDENT_STATUS = require('../constants/studentStatus')
const { resourceScope } = require('../policies/resourceScope')
const responses = require('../constants/messages/adminStudent')
const { SEX_OPTIONS, STUDENT_STATUS_OPTIONS } = require('../constants/profileOptions')

const { STUDENT_GRADE_OPTIONS, readStudentVersion } = require('../services/studentProfileRules')
const { discardUnusedProfileImage } = require('../services/profileImageService')
const studentService = require('../services/studentService')
// Lazy load keeps directory-only controller tests independent of database models.
const gradePromotion = () => require('../services/studentGradePromotionService')

const imageStorage = require('../utils/imageStorage')
const { sendPageError } = require('../utils/pageError')
const { studentDirectoryQuery } = require('../utils/studentDirectory')
const actorIdentity = req => ({ actorId: req.user.id, actorSessionVersion: req.user.sessionVersion })

const adminStudentController = {
  getGradePromotionPage: async (req, res) => {
    const preview = await gradePromotion().previewGradePromotion()
    return res.render('admin/students/promotion', preview)
  },
  promoteGrades: async (req,res) => {
    const result = await gradePromotion().promoteGrades({year:req.body?.year,selected:req.body?.selected},actorIdentity(req))
    if (result.reason==='FORBIDDEN') return sendPageError(res,403)
    if (!result.updated) {
      const preview = await gradePromotion().previewGradePromotion()
      return res.status(result.reason==='STALE_PREVIEW'?409:400).render('admin/students/promotion',{...preview,formError:'選擇無效、學年度已變更或資料已更新，請重新確認名單。'})
    }
    req.flash('success_messages', `已完成 ${result.year} 學年度 ${result.count} 位學生升級。`)
    return res.redirect(navigationUrl(res.locals.workspaceNav,'/admin/students/promotion'))
  },
  getCreateStudentPage: (req, res) => {
    return res.render('admin/students/form', { sexList: SEX_OPTIONS, gradeList: STUDENT_GRADE_OPTIONS, statusList: STUDENT_STATUS_OPTIONS })
  },

  createStudent: async (req, res) => {
    let uploadedImage
    let createCompleted = false

    try {
      const body = req.body ?? {}

      if (Object.hasOwn(body, 'studentNo') || Object.hasOwn(body, 'status') || Object.hasOwn(body, 'version')) {
        return sendPageError(res, 400, '新增學生的學號、學籍及版本由系統管理。')
      }
      if (req.file) {
        uploadedImage = await imageStorage.saveImage({
          sourcePath: req.file.path
        })
      }

      const result = await studentService.createStudent({
        name: body.name,
        sex: body.sex,
        birth: body.birth,
        school: body.school,
        grade: body.grade,
        tel: body.tel,
        address: body.address,
        teachingNote: body.teachingNote,
        administrativeNote: body.administrativeNote,
        duplicateConfirmation: body.duplicateConfirmation,
        image: uploadedImage?.url
      }, actorIdentity(req))

      if (!result.created) {
        if (result.reason === 'FORBIDDEN') return sendPageError(res, 403)
        if (['INVALID_PROFILE','POSSIBLE_DUPLICATE'].includes(result.reason)) {
          const formValues = Object.fromEntries(['name','sex','birth','school','grade','tel','address','teachingNote','administrativeNote'].map(key => [key, typeof body[key] === 'string' ? body[key] : '']))
          return res.status(result.reason === 'POSSIBLE_DUPLICATE' ? 409 : 400).render('admin/students/form', {
            formValues, sexList: SEX_OPTIONS, gradeList: STUDENT_GRADE_OPTIONS,
            duplicateCandidates: result.candidates, duplicateConfirmation: result.token,
            formError: result.reason === 'INVALID_PROFILE' ? '學生基本資料不完整或格式不正確。' : null,
            photoReselect: Boolean(req.file)
          })
        }
        if (result.reason === 'STUDENT_NUMBER_EXHAUSTED') {
          return sendPageError(res, 409, responses.createStudentInvalidStudent)
        }
        return sendPageError(res, 400, responses.createStudentInvalidStudentStatus)
      }

      createCompleted = true

      req.flash('success_messages', responses.createStudentSavedStudentProfile(result.studentNo))
      return res.redirect(navigationUrl(res.locals.workspaceNav, `/admin/students/${result.studentId}`))
    } finally {
      if (uploadedImage && !createCompleted) {
        await discardUnusedProfileImage(uploadedImage.url)
      }

      if (req.file) {
        await imageStorage.discardTempFile(
          req.file.path
        )
      }
    }
  },

  getStudentDetailsPage: async (req, res) => {
    const studentId = Number(req.params.studentId)

    if (!Number.isSafeInteger(studentId) || studentId < 1) {
      return sendPageError(res, 400, responses.getStudentDetailsPageInvalidStudent)
    }

    const student = await studentService.getAdminStudentDetails(
      studentId
    )

    if (!student) {
      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/students'))
    }

    const active = student.status === STUDENT_STATUS.ACTIVE
    const teaching = active ? await studentService.getStudentDetails(studentId, await resourceScope(req.user)) : null
    return res.render('admin/students/detail', {
      directoryQuery: studentDirectoryQuery(req.query), student, active, ownerProfile: true, enrolledCourses: teaching?.enrolledCourses ?? []
    })
  },

  getEditStudentPage: async (req, res) => {
    const studentId = Number(req.params.studentId)

    if (!Number.isSafeInteger(studentId) || studentId < 1) {
      return sendPageError(res, 400, responses.getEditStudentPageInvalidStudent)
    }

    const student = await studentService.getAdminStudentDetails(
      studentId
    )

    if (!student) {
      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/students'))
    }

    const grade = STUDENT_GRADE_OPTIONS.find(option => option.value === student.grade || option.label === student.grade)
    return res.render('admin/students/form', { student: { ...student, grade: grade?.value ?? '' }, sexList: SEX_OPTIONS, gradeList: STUDENT_GRADE_OPTIONS, statusList: STUDENT_STATUS_OPTIONS })
  },

  updateStudent: async (req, res) => {
    let uploadedImage
    let updateCompleted = false

    try {
      const studentId = Number(req.params.studentId)

      if (!Number.isSafeInteger(studentId) || studentId < 1) {
        return sendPageError(res, 400, responses.updateStudentInvalidStudent)
      }

      const body = req.body ?? {}
      const version = readStudentVersion(body.version)
      if (Object.hasOwn(body, 'studentNo') || !Number.isInteger(version) || !['1','2'].includes(body.status)) {
        return sendPageError(res, 400, '學生資料版本或狀態不正確，請重新開啟表單。')
      }

      if (body.removeImage !== undefined && (body.removeImage !== '1' || req.file)) {
        return sendPageError(res, 400, '請選擇替換照片或移除照片，不可同時操作。')
      }
      if (req.file) {
        uploadedImage = await imageStorage.saveImage({
          sourcePath: req.file.path
        })
      }

      const result = await studentService.updateStudent(studentId, {
        name: body.name,
        sex: body.sex,
        birth: body.birth,
        school: body.school,
        grade: body.grade,
        tel: body.tel,
        address: body.address,
        status: Number(body.status),
        version,
        teachingNote: body.teachingNote,
        administrativeNote: body.administrativeNote,
        reason: body.reason,
        image: body.removeImage === '1' ? null : uploadedImage?.url
      }, actorIdentity(req))

      if (!result.updated) {
        if (result.reason === 'FORBIDDEN') return sendPageError(res, 403)
        if (result.reason === 'REASON_REQUIRED') return sendPageError(res, 400, '學籍異動或更正離校學生資料須填寫原因。')
        if (result.reason === 'STALE_VERSION') return sendPageError(res, 409, '學生資料已由其他操作更新，請重新開啟表單確認。')
        if (result.reason === 'INVALID_PROFILE' || result.reason === 'INVALID_VERSION') return sendPageError(res, 400, '學生基本資料或版本不正確。')
        if (result.reason === 'INVALID_STATUS') {
          return sendPageError(res, 400, responses.updateStudentInvalidStudentStatus)
        }

        if (result.reason === 'FUTURE_ENROLLMENT') {
          req.flash('error_messages', responses.updateStudentUnavailableStudentEnrollment)
          return res.redirect(navigationUrl(res.locals.workspaceNav, `/admin/students/${studentId}/edit`))
        }

        req.flash('error_messages', responses.updateStudentNotFoundStudentProfile)
        return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/students'))
      }

      updateCompleted = true

      req.flash('success_messages', responses.updateStudentSavedStudentProfile)
      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/students'))
    } finally {
      if (uploadedImage && !updateCompleted) {
        await discardUnusedProfileImage(uploadedImage.url)
      }

      if (req.file) {
        await imageStorage.discardTempFile(
          req.file.path
        )
      }
    }
  },

  getDeleteStudentPage: async (req, res) => {
    const id = Number(req.params.studentId)
    if (!Number.isSafeInteger(id) || id < 1) return sendPageError(res, 400)
    const preview = await studentService.getStudentDeletionPreview(id)
    if (!preview) return sendPageError(res, 404)
    return res.render('admin/students/delete', { ...preview, blockers: preview.reasons.map(reason => responses.deleteStudentErrors[reason] || responses.deleteStudentUnavailableStudentProfile) })
  },

  deleteStudent: async (req, res) => {
    const studentId = Number(req.params.studentId)

    if (!Number.isSafeInteger(studentId) || studentId < 1) {
      return sendPageError(res, 400, responses.deleteStudentInvalidStudent)
    }

    const version = readStudentVersion(req.body?.version)
    if (!Number.isInteger(version) || req.body?.confirm !== '1') return sendPageError(res, 400, '請重新開啟刪除確認頁。')
    const result = await studentService.deleteStudent(studentId, actorIdentity(req), req.body?.reason, version)

    if (!result.deleted) {
      if (result.reason === 'FORBIDDEN') return sendPageError(res, 403)
      if (result.reason === 'REASON_REQUIRED') return sendPageError(res, 400, '請填寫刪除原因。')
      if (result.reason === 'STALE_VERSION') return sendPageError(res, 409, '學生資料已更新，請重新確認刪除。')
      const errorMessages = responses.deleteStudentErrors

      req.flash(
        'error_messages',
        errorMessages[result.reason] ?? responses.deleteStudentUnavailableStudentProfile
      )

      return res.redirect(navigationUrl(res.locals.workspaceNav, `/admin/students/${studentId}/delete`))
    }

    req.flash('success_messages', responses.deleteStudentSavedStudentProfile)
    return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/students'))
  },
}

module.exports = adminStudentController
