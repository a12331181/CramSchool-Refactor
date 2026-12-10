// 呈現管理員補課清單，接收補課安排與完成決定。

const responses = require('../constants/messages/makeup')
const { DIRECTORY_PAGE_SIZE } = require('../constants/pagination')

const makeup = require('../services/makeupService')
const { categories } = require('../services/makeupReadRules')

const { getTaipeiDate, isTaipeiDateKey } = require('../utils/date')
const { readPositiveId, readNonNegativeInt32 } = require('../utils/formNumbers')
const { WARNING_LABELS } = require('../utils/workforceSchedule')
const { sendPageError } = require('../utils/pageError')
const { getPageOffset, getPagination, getPaginationLinks } = require('../utils/pagination')

async function list(req, res) {
  const date = req.query.date ?? getTaipeiDate()
  const page = getPageOffset(req.query.page, DIRECTORY_PAGE_SIZE)
  const id = req.query.attendId
  if (!isTaipeiDateKey(date) || !page || (id !== undefined && !Number.isInteger(readPositiveId(id))))
    return sendPageError(res, 400, responses.listInvalidPageDate)
  const filters = {}
  for (const key of ['studentId','courseId']) {
    if (req.query[key]) {
      const value = readPositiveId(req.query[key]); if (!Number.isInteger(value)) return sendPageError(res, 400, responses.listInvalidPageDate)
      filters[key] = value
    }
  }
  for (const [key, allowed] of Object.entries({ status: ['excused','absent'], resolution: Object.keys(categories) })) {
    if (req.query[key]) {
      if (!allowed.includes(req.query[key])) return sendPageError(res, 400, responses.listInvalidPageDate)
      filters[key] = req.query[key]
    }
  }
  if (req.query.originalDate) {
    if (!isTaipeiDateKey(req.query.originalDate)) return sendPageError(res, 400, responses.listInvalidPageDate)
    filters.originalDate = req.query.originalDate
  }
  const data = await makeup.list({ offset: page.offset, limit: DIRECTORY_PAGE_SIZE, attendId: id, date, ...filters })
  const pageUrl = n =>
    '/cramschool/makeups?' + new URLSearchParams({ date, ...filters, page: n, ...(id && { attendId: id }) })
  const pagination = getPagination({ page: page.page, pageSize: DIRECTORY_PAGE_SIZE, totalCount: data.count })
  if (page.page > pagination.totalPages) return res.redirect(pageUrl(pagination.totalPages))
  return res.render('school/makeups', {
    ...data,
    ...filters,
    resolutionOptions: Object.entries(categories).map(([value,label])=>({value,label,selected:filters.resolution===value})),
    date,
    attendId: id,
    ...getPaginationLinks(pagination, pageUrl)
  })
}
async function update(req, res) {
  const b = req.body ?? {}
  const attendId = readPositiveId(req.params.id)
  const version = readNonNegativeInt32(b.version)
  const attendVersion = readNonNegativeInt32(b.attendVersion)
  const targetId = b.targetId === undefined || b.targetId === '' ? null : readPositiveId(b.targetId)
  if (!Number.isInteger(attendId) || !Number.isInteger(version) || !Number.isInteger(attendVersion) ||
      (targetId !== null && !Number.isInteger(targetId)))
    return sendPageError(res, 400, responses.updateInvalidProfile)
  let standalone = null
  if (b.createStandalone === '1') {
    const teacherId=readPositiveId(b.teacherId), classroomId=readPositiveId(b.classroomId)
    if (![teacherId,classroomId].every(Number.isInteger) || targetId !== null || b.state!=='scheduled') return sendPageError(res,400,responses.updateInvalidProfile)
    standalone={teacherId,classroomId,startAt:b.startAt,endAt:b.endAt,content:b.content,conflictKey:b.conflictKey}
  }
  const ok = await makeup.update({
    standalone,
    attendId,
    attendVersion,
    approveUnexcused: b.approveUnexcused === '1',
    confirmCrossClass: b.confirmCrossClass === '1',
    version,
    state: b.state,
    targetId,
    actorId: req.user.id,
    actorSessionVersion: req.user.sessionVersion,
    reason: b.reason,
    studentConflictKey: b.studentConflictKey,
    studentConflictReason: b.studentConflictReason
  })
  if (ok?.requiresConfirmation) return res.status(409).render('school/makeup-confirm', {
    attendId, attendVersion, version, standalone, key:ok.key,
    warnings:ok.warnings.map(w=>({date:w.date,label:WARNING_LABELS[w.code]})),
    approveUnexcused:b.approveUnexcused==='1',date:isTaipeiDateKey(b.date)?b.date:getTaipeiDate()
  })
  if (ok?.requiresStudentConfirmation) return res.status(409).render('school/makeup-student-confirm', {
    attendId, attendVersion, version, standalone, targetId: ok.targetId, key: ok.key, conflicts: ok.conflicts,
    approveUnexcused: b.approveUnexcused === '1', confirmCrossClass: b.confirmCrossClass === '1', reason: b.reason,
    date: isTaipeiDateKey(b.date) ? b.date : getTaipeiDate(), workspaceTitle: '補課學生衝堂確認'
  })
  if (ok !== true) return sendPageError(res, 409, responses.updateUnavailableSessionAttendanceStatus)
  return res.redirect(
    303,
    '/cramschool/makeups?attendId=' + req.params.id + (isTaipeiDateKey(b.date) ? '&date=' + b.date : '')
  )
}
module.exports = { list, update }
