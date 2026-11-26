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

    const meetings = await meetingService.getMeetingsPage({ offset, limit: SCHOOL_RECORDS_PAGE_SIZE })

    const pagination = getPagination({ page, pageSize: SCHOOL_RECORDS_PAGE_SIZE, totalCount: meetings.count })
    const pageUrl = targetPage => `/cramschool/meetings?page=${targetPage}`

    if (page > pagination.totalPages) {
      return res.redirect(pageUrl(pagination.totalPages))
    }

    return res.render('school/meetings/index', {
      meetings: meetings.rows.map((record, index) => ({ ...record, rowNumber: offset + index + 1 })),
      isAdmin: req.user.isAdmin,
      ...getPaginationLinks(pagination, pageUrl)
    })
  },

  getMeetingDetailsPage: async (req, res) => {
    const meeting = await meetingService.getMeetingDetails(req.params.meetingId)
    if (!meeting) return res.redirect('/cramschool/meetings')

    return res.render('school/meetings/detail', { meeting, ...await recordContents(meeting, 'meeting', req.baseUrl + req.path) })
  },

  getCreateMeetingPage: async (req, res) => {
    const teacher = await meetingService.getMeetingAuthor(req.user.id)
    return res.render('school/meetings/create', { teacher })
  },

  createMeeting: async (req, res) => {
    const { date, subject, content } = req.body ?? {}
    if (![date, subject, content].every(value => typeof value === 'string' && value.trim()) ||
        subject.length > 40 || Buffer.byteLength(content) > 60_000 || !isTaipeiDateKey(date)) {
      return sendPageError(res, 400, responses.createMeetingInvalidDateContent)
    }
    const attachments = await validateUploads(req.files)
    if (!attachments) return sendPageError(res, 400, responses.createMeetingMessageAttachment)
    const created = await meetingService.createMeeting({ userId: req.user.id, date, subject, content, attachments, richText: req.body.format === 'simple' })
    if (!created) {
      req.flash('error_messages', responses.createMeetingNotFoundTeacherRecordProfile)
      return res.redirect('/cramschool/meetings')
    }

    req.flash('success_messages', responses.createMeetingSavedRecordMeeting)
    return res.redirect(303, '/cramschool/meetings/' + created.id)
  },

  deleteMeeting: async (req, res) => {
    const deleted = await meetingService.deleteMeeting(req.params.meetingId)
    req.flash(
      deleted ? 'success_messages' : 'error_messages',
      deleted ? responses.deleteMeetingSavedRecordMeeting : responses.deleteMeetingNotFoundRecordMeeting
    )
    return res.redirect('/cramschool/meetings')
  }
}

module.exports = meetingController
