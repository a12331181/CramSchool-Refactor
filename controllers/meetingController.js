const { returnUrl, navigationUrl } = require('../utils/workspaceNavigation')
// 處理會議紀錄的列表、建立、閱讀及刪除。

const responses = require('../constants/messages/meeting')
const { SCHOOL_RECORDS_PAGE_SIZE } = require('../constants/pagination')

const meetingService = require('../services/meetingService')
const { validateUploads, recordContents } = require('../services/recordAttachmentService')

const { accountLabel } = require('../utils/accountLabel')
const { getTaipeiDate, isTaipeiDateKey } = require('../utils/date')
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
    return res.render('school/meetings/create', { teacher, organizerLabel:accountLabel({name:teacher.name,userNo:teacher.User?.userNo,id:req.user.id}), today:getTaipeiDate(), staff: await meetingService.getParticipantOptions() })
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
    const created = await meetingService.createMeeting({ viewer: req.user, date, subject, content, attachments, richText: req.body.format === 'simple', participants: req.body.participants ?? '' })
    if (!created) {
      req.flash('error_messages', responses.createMeetingNotFoundTeacherRecordProfile)
      return res.redirect(returnUrl(res.locals.workspaceNav, '/cramschool/meetings'))
    }

    req.flash('success_messages', responses.createMeetingSavedRecordMeeting)
    return res.redirect(303, navigationUrl(res.locals.workspaceNav, '/cramschool/meetings/' + created.id))
  },

  getEditMeetingPage: async (req, res) => {
    const meeting = await meetingService.getMeetingDetails(req.params.meetingId, req.user)
    if (!meeting?.canEdit) return sendPageError(res, 404)
    return res.render('school/meetings/edit', { meeting, editing:true, organizerLabel:meeting.organizerLabel, staff: await meetingService.getParticipantOptions(meeting.participantAccounts), ...await recordContents(meeting, 'meeting', '/cramschool/meetings/' + meeting.id) })
  },
  authorizeMeetingEdit: async (req, res, next) => {
    const meeting = await meetingService.getMeetingDetails(req.params.meetingId, req.user)
    if (!meeting?.canEdit) return sendPageError(res, 404)
    return next()
  },
  updateMeeting: async (req, res) => {
    const attachments = await validateUploads(req.files)
    if (!attachments) return sendPageError(res, 400)
    const { date, subject, content, version, participants, replace, removedAttachmentIds, format } = req.body ?? {}
    const saved = await meetingService.updateMeeting({ viewer: req.user, meetingId: req.params.meetingId, date, subject, content, version, participants, replace: replace === '1', removedAttachmentIds, richText: format === 'simple', attachments })
    if (!saved) return sendPageError(res, 409, '會議或表單已變更，或參與者／附件資料不合法。')
    return res.redirect(303, '/cramschool/meetings/' + saved.id)
  },
  deleteMeeting: async (req, res) => {
    if (!await meetingService.deleteMeeting({ viewer: req.user, meetingId: req.params.meetingId, version: req.body?.version })) return sendPageError(res, 409)
    return res.redirect(303, '/cramschool/meetings')
  }
}
module.exports = meetingController
