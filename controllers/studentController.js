// 顯示學生基本資料、修課與歷次出缺席。

const { studentAttendanceLabels:ATTEND_STATUS_LABELS } = require('../services/studentAttendanceState')
const responses = require('../constants/messages/student')

const studentService = require('../services/studentService')
const { resourceScope } = require('../policies/resourceScope')

const { formatTaipeiDateTime } = require('../utils/date')
const { readPositiveId } = require('../utils/formNumbers')
const { readStudentVersion } = require('../services/studentProfileRules')
const { sendPageError } = require('../utils/pageError')
const {getPageOffset,getPagination,getPaginationLinks}=require('../utils/pagination')
const { studentDirectoryQuery } = require('../utils/studentDirectory')
const { navigationUrl, paginationUrl } = require('../utils/workspaceNavigation')

const studentController = {
  getStudentDetailsPage: async (req, res) => {
    const studentId = readPositiveId(req.params.studentId)
    if (!Number.isSafeInteger(studentId)) return sendPageError(res, 404)
    const scope = await resourceScope(req.user)
    const result = await studentService.getStudentDetails(studentId, scope)

    if (!result) {
      return sendPageError(res, 404)
    }

    return res.render('students/detail', { ...result, restrictedProfile: !scope.admin, directoryQuery: studentDirectoryQuery(req.query) })
  },

  updateTeachingNote: async (req, res) => {
    const studentId = readPositiveId(req.params.studentId)
    const body = req.body ?? {}
    if (!Number.isSafeInteger(studentId) || Object.keys(body).some(key => !['_csrf','teachingNote','version'].includes(key)) || typeof body.teachingNote !== 'string') return sendPageError(res, 400)
    const version = readStudentVersion(body.version)
    const result = await studentService.updateTeachingNote(studentId, { teachingNote: body.teachingNote, version }, { actorId: req.user.id, actorSessionVersion: req.user.sessionVersion })
    if (!result.updated) {
      if (result.reason === 'FORBIDDEN') return sendPageError(res, 404)
      if (['STALE_VERSION','INVALID_VERSION','INVALID_PROFILE'].includes(result.reason)) {
        const scope=await resourceScope(req.user)
        const current=await studentService.getStudentDetails(studentId,scope)
        if(!current?.ownerProfile)return sendPageError(res,404)
        const staleNote=result.reason!=='INVALID_PROFILE'||current.student.version!==version
        return res.status(staleNote?409:400).render('students/detail',{...current,restrictedProfile:!scope.admin,staleNote,noteError:!staleNote,noteDraft:body.teachingNote,directoryQuery:studentDirectoryQuery(req.query)})
      }
      return sendPageError(res, 400, '共用備註或資料版本不正確。')
    }
    req.flash('success_messages', '已儲存共用備註。')
    return res.redirect(303, navigationUrl(res.locals?.workspaceNav, `/cramschool/students/${studentId}`)+'#teacher-note')
  },

  getStudentAttendanceHistoryPage: async (req, res) => {
    const courseId = readPositiveId(req.params.courseId)
    const studentId = readPositiveId(req.params.studentId)
    if (![courseId, studentId].every(id => Number.isSafeInteger(id) && id > 0)) {
       return sendPageError(res, 400, responses.getStudentAttendanceHistoryPageInvalidStudentCourse)
    }

    const pageSize=20, paging=getPageOffset(req.query?.historyPage,pageSize)
    if(!paging)return sendPageError(res,400)
    const result = await studentService.getStudentAttendanceHistory({ courseId, studentId, scope: await resourceScope(req.user), offset:paging.offset,limit:pageSize })
    if (!result) return sendPageError(res, 404)

    const pagination=getPagination({page:paging.page,pageSize,totalCount:result.count})
    const pageUrl=n=>`/cramschool/students/${studentId}/courses/${courseId}/attend?historyPage=${n}`
    if(paging.page>pagination.totalPages)return res.redirect(302,paginationUrl(res.locals?.workspaceNav,pageUrl(pagination.totalPages)))
    return res.render('students/attendance', {
      totalCount:result.count,...getPaginationLinks(pagination,pageUrl),
      student: result.student,
      canReadProfile: result.canReadProfile,
      canReadRoster: result.canReadRoster,
      course: result.course,
      attends: result.attends.map(({ calendarId, startAt, legacyDate, content, status, reason, isCancelled, isOverdue }) => ({
        calendarId,
        startAtText: formatTaipeiDateTime(startAt)||(legacyDate?`${legacyDate}（時間待核對）`:'時間待核對'),
        content,
        statusText: isOverdue?'逾期待點名':Object.hasOwn(ATTEND_STATUS_LABELS, status) ? ATTEND_STATUS_LABELS[status] : '待核對',
        reason,
        isCancelled
      }))
    })
  }
}

module.exports = studentController
