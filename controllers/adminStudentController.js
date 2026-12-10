const { returnUrl, navigationUrl } = require('../utils/workspaceNavigation')
// 處理管理端學生資料、在學狀態及選課頁面。

const STUDENT_STATUS = require('../constants/studentStatus')
const responses = require('../constants/messages/adminStudent')
const { SEX_OPTIONS } = require('../constants/profileOptions')

const { STUDENT_GRADE_OPTIONS, readStudentVersion, studentGradeLabel } = require('../services/studentProfileRules')
const { discardUnusedProfileImage } = require('../services/profileImageService')
const studentService = require('../services/studentService')
// Lazy load keeps directory-only controller tests independent of database models.
const gradePromotion = () => require('../services/studentGradePromotionService')
const departure = () => require('../services/studentDepartureService')

const imageStorage = require('../utils/imageStorage')
const { sendPageError } = require('../utils/pageError')
const { studentDirectoryQuery } = require('../utils/studentDirectory')
const { readPositiveId } = require('../utils/formNumbers')
const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const { getPageOffset,getPagination,getPaginationLinks } = require('../utils/pagination')
const { getTaipeiMonthRange, getTaipeiDate } = require('../utils/date')
const { categories: makeupCategories } = require('../services/makeupReadRules')
const { readWorkspace,tabs,pageSize } = require('../services/studentWorkspaceService')
const actorIdentity = req => ({ actorId: req.user.id, actorSessionVersion: req.user.sessionVersion })
const fieldMessages = Object.freeze({name:'請填寫姓名（最多50字元）。',sex:'請選擇性別。',birth:'請填寫有效生日，不可晚於今日。',school:'請填寫學校（最多100字元）；未入學可填「尚未入學」。',grade:'請選擇有效年級。',tel:'請填寫有效電話（最多30字元）。',address:'請填寫地址（最多255字元）。',teachingNote:'教學備註最多2000字元。',administrativeNote:'行政備註最多2000字元。'})
function profileFieldErrors(fields) {
  return Object.fromEntries((Array.isArray(fields)?fields:[]).filter(k=>Object.hasOwn(fieldMessages,k)).map(k=>[k,fieldMessages[k]]))
}
function formContext(extra={}) {
  const values=extra.student??extra.formValues??{}
  const selectedSex=SEX_OPTIONS.includes(values.sex)?values.sex:''
  const selectedGrade=STUDENT_GRADE_OPTIONS.find(g=>g.value===values.grade||g.label===values.grade)?.value??''
  return {sexList:SEX_OPTIONS,gradeList:STUDENT_GRADE_OPTIONS,today:getTaipeiDate(),...extra,selectedSex,selectedGrade}
}


// Optional same-origin response contract for an already selected photo. It does
// not relax authentication, CSRF, input validation, or transaction checks.
const wantsPhotoRetry = req => req.get?.('X-Student-Photo-Retry') === '1'
function renderProfileRetry(req,res,status,context) {
  if (!wantsPhotoRetry(req)) return res.status(status).render('admin/students/form', formContext(context))
  return res.status(status).json({ studentPhotoRetry: true,
    formError: context.formError ?? null, fieldErrors: context.fieldErrors ?? {},
    reasonError: Boolean(context.reasonError), staleProfile: Boolean(context.staleProfile),
    duplicateCandidates: (context.duplicateCandidates ?? []).map(c=>({id:c.id,name:c.name,studentNo:c.studentNo,grade:studentGradeLabel(c.grade),status:c.status,match:c.match})),
    duplicateConfirmation: context.duplicateConfirmation ?? null,
    latestUrl: context.staleProfile ? navigationUrl(res.locals?.workspaceNav, `/admin/students/${context.student.id}/edit`) : null
  })
}
function redirectProfileSaved(req,res,url) {
  if (wantsPhotoRetry(req)) return res.json({ studentPhotoSaved:true, redirect:url })
  return res.redirect(url)
}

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
    return res.render('admin/students/form', formContext())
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
          return renderProfileRetry(req,res,result.reason === 'POSSIBLE_DUPLICATE' ? 409 : 400,{
            formValues, fieldErrors:profileFieldErrors(result.fields),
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
      return redirectProfileSaved(req,res,navigationUrl(res.locals.workspaceNav, `/admin/students/${result.studentId}`))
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
    if (!isEffectiveAdmin(req.user)) return sendPageError(res,403)
    const studentId = readPositiveId(req.params.studentId)
    if (!Number.isSafeInteger(studentId)) {
      return sendPageError(res, 400, responses.getStudentDetailsPageInvalidStudent)
    }
    const tab = req.query.tab ?? 'profile'
    const paging = getPageOffset(req.query.detailPage,pageSize)
    const attendMonth = req.query.attendMonth ?? ''
    const attendCourse = req.query.attendCourse === undefined || req.query.attendCourse === '' ? undefined : readPositiveId(req.query.attendCourse)
    const makeupResolution = req.query.makeupResolution ?? ''
    const makeupFilters = ['', ...Object.keys(makeupCategories)]
    if (!tabs.includes(tab) || !paging || (attendMonth !== '' && !getTaipeiMonthRange(attendMonth)) || (attendCourse !== undefined && !Number.isSafeInteger(attendCourse)) || !makeupFilters.includes(makeupResolution)) return sendPageError(res,400,'學生工作台篩選條件不正確。')

    const student = await studentService.getAdminStudentDetails(
      studentId
    )

    if (!student) {
      return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/students'))
    }

    const active = student.status === STUDENT_STATUS.ACTIVE
    const workspace = await readWorkspace(student,req.user,{tab,offset:paging.offset,attendMonth,attendCourse,makeupResolution})
    if(!workspace)return sendPageError(res,403)
    const base=`/admin/students/${studentId}`
    const url=(nextTab,detailPage,resolution=makeupResolution)=>{
      const params=new URLSearchParams({tab:nextTab});if(detailPage)params.set('detailPage',String(detailPage));if(nextTab==='attendance'){if(attendMonth)params.set('attendMonth',attendMonth);if(attendCourse)params.set('attendCourse',String(attendCourse))}if(nextTab==='makeup'&&resolution)params.set('makeupResolution',resolution)
      return navigationUrl(res.locals?.workspaceNav,`${base}?${params}`)
    }
    const makeupOptions = makeupFilters.map(value=>({value,label:makeupCategories[value]||'全部紀錄',selected:value===makeupResolution}))
    const labels=['基本資料','修課紀錄','出缺席','補課','帳務','異動紀錄']
    const tabLinks=tabs.map((key,i)=>({label:labels[i],url:url(key),selected:key===tab}))
    const pagination=getPagination({page:paging.page,pageSize,totalCount:workspace.count??0})
    if(paging.page>pagination.totalPages)return res.redirect(302,url(tab,pagination.totalPages))
    const viewFlags=Object.fromEntries(tabs.map(key=>[key+'Tab',key===tab]))
    return res.render('admin/students/detail', {
      directoryQuery: studentDirectoryQuery(req.query), student, active, ownerProfile: true,
      ...workspace,...viewFlags,tabLinks,makeupOptions, ...getPaginationLinks(pagination,n=>url(tab,n)),attendanceUrl:url('attendance'),courseUrl:url('courses'),makeupUrl:url('makeup',undefined,''),absenceDecisionUrl:url('makeup',undefined,'unreviewed'),compensationReviewUrl:url('makeup',undefined,'review'),billingUrl:url('billing'),
      filterNavFrom:res.locals?.workspaceNav?.root?.href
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
    return res.render('admin/students/form', formContext({ student: { ...student, grade: grade?.value ?? '' } }))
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
      if (Object.hasOwn(body, 'studentNo') || !Number.isInteger(version) || Object.hasOwn(body, 'status')) {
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
          version,
        teachingNote: body.teachingNote,
        administrativeNote: body.administrativeNote,
        reason: body.reason,
        image: body.removeImage === '1' ? null : uploadedImage?.url
      }, actorIdentity(req))

      if (!result.updated) {
        if (result.reason === 'FORBIDDEN') return sendPageError(res, 403)
        if (['REASON_REQUIRED','STALE_VERSION','INVALID_PROFILE','INVALID_VERSION'].includes(result.reason)) {
          const current = await studentService.getAdminStudentDetails(studentId)
          if (!current) return sendPageError(res,404)
          const staleProfile = result.reason === 'STALE_VERSION' || current.version !== version
          const values = Object.fromEntries(['name','sex','birth','school','grade','tel','address','teachingNote','administrativeNote'].map(key=>[key,typeof body[key]==='string'?body[key]:'']))
          return renderProfileRetry(req,res,staleProfile?409:400,{
            student:{...current,...values,version}, fieldErrors:staleProfile?{}:profileFieldErrors(result.fields), removeImageRequested:!staleProfile&&body.removeImage==='1', reasonError:!staleProfile&&result.reason==='REASON_REQUIRED',
            staleProfile, reason:typeof body.reason==='string'?body.reason:'',photoReselect:Boolean(req.file),
            formError:staleProfile?'資料已變更。下方保留本次輸入供核對，不能直接覆寫；請另開最新表單。':result.reason==='REASON_REQUIRED'?'更正離校學生資料須填寫原因。':'學生基本資料或版本不正確。'
          })
        }
        if (result.reason === 'LIFECYCLE_REQUIRED') return sendPageError(res, 400, '學籍異動請使用獨立操作。')

        req.flash('error_messages', responses.updateStudentNotFoundStudentProfile)
        return res.redirect(returnUrl(res.locals.workspaceNav, '/admin/students'))
      }

      updateCompleted = true

      req.flash('success_messages', responses.updateStudentSavedStudentProfile)
      return redirectProfileSaved(req,res,navigationUrl(res.locals.workspaceNav, `/admin/students/${studentId}`))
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

  getDeparturePage: async (req,res) => {
    const id=Number(req.params.studentId)
    if(!Number.isSafeInteger(id)||id<1)return sendPageError(res,400)
    const result=await departure().previewDeparture(id,actorIdentity(req))
    if(result.reason==='FORBIDDEN')return sendPageError(res,403)
    if(result.reason==='STUDENT_NOT_FOUND')return sendPageError(res,404)
    if(!result.ok)return sendPageError(res,409,'學籍或資料版本不允許辦理離校。')
    return res.render('admin/students/departure',result.preview)
  },
  departStudent: async (req,res) => {
    const id=Number(req.params.studentId)
    if(!Number.isSafeInteger(id)||id<1)return sendPageError(res,400)
    const body=req.body??{}
    const result=await departure().departStudent(id,body,actorIdentity(req))
    if(result.ok){
      req.flash('success_messages','已辦理離校。歷史、帳務及選定保留的補課資格未刪除。')
      return res.redirect(navigationUrl(res.locals.workspaceNav,`/admin/students/${id}`))
    }
    if(result.reason==='FORBIDDEN')return sendPageError(res,403)
    if(result.reason==='STUDENT_NOT_FOUND')return sendPageError(res,404)
    const retry=result.preview?{ok:true,preview:result.preview}:await departure().previewDeparture(id,actorIdentity(req))
    if(!retry.ok)return sendPageError(res,retry.reason==='FORBIDDEN'?403:409,'學籍或資料版本已變更。')
    const formError=result.reason==='CONFIRMATION_REQUIRED'?'請選擇離校原因、逐筆補課處理方式並確認。取消或結案須另填原因。':result.reason==='ENROLLMENT_REVIEW'?'存在異常選課期間，請先核對。':result.reason==='DECISION_CONFLICT'?'補課或選課處理未通過，整批未儲存，請重新核對。':'資料已變更，請重新確認離校影響。'
    return res.status(result.reason==='CONFIRMATION_REQUIRED'?400:409).render('admin/students/departure',{
      ...retry.preview,formError,categoryValue:typeof body.category==='string'?body.category:'',detailValue:typeof body.detail==='string'?body.detail:''
    })
  },

  getReactivateStudentPage: async (req, res) => {
    const id = Number(req.params.studentId)
    if (!Number.isSafeInteger(id) || id < 1) return sendPageError(res, 400)
    const student = await studentService.getAdminStudentDetails(id)
    if (!student) return sendPageError(res, 404)
    if (student.status !== STUDENT_STATUS.LEFT) return sendPageError(res, 409, '此學生目前不是離校狀態。')
    return res.render('admin/students/reactivate', { student })
  },
  reactivateStudent: async (req, res) => {
    const id = Number(req.params.studentId)
    if (!Number.isSafeInteger(id) || id < 1) return sendPageError(res, 400)
    const body = req.body ?? {}
    const result = await studentService.reactivateStudent(id, { version: readStudentVersion(body.version), reason: body.reason, confirm: body.confirm === '1' }, actorIdentity(req))
    if (result.updated) {
      req.flash('success_messages', '已重新入校，原修課及帳務歷史保留，未自動恢復選課。')
      return res.redirect(navigationUrl(res.locals.workspaceNav, `/admin/students/${id}`))
    }
    if (result.reason === 'FORBIDDEN') return sendPageError(res, 403)
    if (result.reason === 'STUDENT_NOT_FOUND') return sendPageError(res, 404)
    const student = await studentService.getAdminStudentDetails(id)
    if (!student) return sendPageError(res, 404)
    if (student.status !== STUDENT_STATUS.LEFT) return sendPageError(res, 409, '此學生的學籍已變更。')
    const conflict = ['STALE_VERSION', 'ENROLLMENT_REVIEW', 'INVALID_STATUS'].includes(result.reason)
    return res.status(conflict ? 409 : 400).render('admin/students/reactivate', {
      student, reason: typeof body.reason === 'string' ? body.reason : '',
      formError: result.reason === 'ENROLLMENT_REVIEW' ? '仍有未結束或異常選課期間，請先核對，不可自動恢復。' : conflict ? '資料已更新，請重新確認。' : '請填寫合法原因並確認重新入校。'
    })
  },

  getDeleteStudentPage: async (req, res) => {
    const id = Number(req.params.studentId)
    if (!Number.isSafeInteger(id) || id < 1) return sendPageError(res, 400)
    const preview = await studentService.getStudentDeletionPreview(id)
    if (!preview) return sendPageError(res, 404)
    const groups=[['學籍歷史',['HAS_LIFECYCLE_HISTORY']],['選課及單堂資格',['HAS_ENROLLMENTS','HAS_SESSION_GRANTS']],['點名及補課',['HAS_ATTENDANCE','HAS_MAKEUP_ATTEMPTS']],['學費及收款',['HAS_TUITION_BILLS','HAS_TUITION','HAS_COURSE_CLAIMS','HAS_PAYMENT_GROUPS']]]
    const deletionChecks=groups.map(([label,codes])=>({label,blocked:codes.some(code=>preview.reasons.includes(code))}))
    return res.render('admin/students/delete', { ...preview, deletionChecks, blockers: preview.reasons.map(reason => responses.deleteStudentErrors[reason] || responses.deleteStudentUnavailableStudentProfile) })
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
