const { returnUrl, navigationUrl } = require('../utils/workspaceNavigation')
// 處理會議紀錄的列表、建立、閱讀及刪除。

const responses = require('../constants/messages/meeting')
const { SCHOOL_RECORDS_PAGE_SIZE } = require('../constants/pagination')

const meetingService = require('../services/meetingService')
const { validateUploads, recordContents } = require('../services/recordAttachmentService')

const { isTaipeiDateKey } = require('../utils/date')
const { sendPageError } = require('../utils/pageError')
const { getPagination, getPaginationLinks, getPageOffset } = require('../utils/pagination')

const meetingController = {
  getMeetingListPage: async (req, res) => {
    const listPage = getPageOffset(req.query.page, SCHOOL_RECORDS_PAGE_SIZE)
    if (!listPage) {
      return sendPageError(res, 400, responses.getMeetingListPageInvalidPage)
    }
    const { page, offset } = listPage

    const meetings = await meetingService.getMeetingsPage({ offset, limit: SCHOOL_RECORDS_PAGE_SIZE, viewer: req.user })

    const pagination = getPagination({ page, pageSize: SCHOOL_RECORDS_PAGE_SIZE, totalCount: meetings.count })
    const pageUrl = targetPage => `/cramschool/meetings?page=${targetPage}`

    if (page > pagination.totalPages) {
      return res.redirect(pageUrl(pagination.totalPages))
    }

    return res.render('school/meetings/index', {
      meetings: meetings.rows.map((record, index) => ({ ...record, rowNumber: offset + index + 1 })),
      ...getPaginationLinks(pagination, pageUrl)
    })
  },

  getMeetingDetailsPage: async (req, res) => {
    const meeting = await meetingService.getMeetingDetails(req.params.meetingId, req.user)
    if (!meeting) return sendPageError(res, 404)

    return res.render('school/meetings/detail', { meeting, ...await recordContents(meeting, 'meeting', req.baseUrl + req.path) })
  },

  getCreateMeetingPage: async (req, res) => {
    const teacher = await meetingService.getMeetingAuthor(req.user)
    if (!teacher) return sendPageError(res, 403, '目前帳號無唯一教師關聯，無法建立舊格式會議。')
    return res.render('school/meetings/create', { teacher })
  },

  authorizeMeetingCreate: async (req, res, next) => {
    if (!await meetingService.getMeetingAuthor(req.user)) return sendPageError(res, 403)
    return next()
  },

  createMeeting: async (req, res) => {
    const { date, subject, content } = req.body ?? {}
    if (![date, subject, content].every(value => typeof value === 'string' && value.trim()) ||
        subject.length > 40 || Buffer.byteLength(content) > 60_000 || !isTaipeiDateKey(date)) {
      return sendPageError(res, 400, responses.createMeetingInvalidDateContent)
    }
    const attachments = await validateUploads(req.files)
    if (!attachments) return sendPageError(res, 400, responses.createMeetingMessageAttachment)
    const created = await meetingService.createMeeting({ viewer: req.user, date, subject, content, attachments, richText: req.body.format === 'simple' })
    if (!created) {
      req.flash('error_messages', responses.createMeetingNotFoundTeacherRecordProfile)
      return res.redirect(returnUrl(res.locals.workspaceNav, '/cramschool/meetings'))
    }

    req.flash('success_messages', responses.createMeetingSavedRecordMeeting)
    return res.redirect(303, navigationUrl(res.locals.workspaceNav, '/cramschool/meetings/' + created.id))
  },

  // 舊紀錄不允許實體刪除；正式邏輯刪除於會議功能階段實作。
  deleteMeeting: (req, res) => sendPageError(res, 409, '歷史會議暫停刪除，待正式邏輯刪除功能完成。')
}

module.exports = meetingController
