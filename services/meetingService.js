// 讀寫會議及作者資料。參與者資料表尚未建立前，僅原作者及管理員可查閱。
const { Meeting, Teacher, User, sequelize } = require('../models')
const { createSchoolRecord } = require('./recordAttachmentService')
const { getTeacherAccountInclude } = require('./teacherService')
const { recordWhere, getRecordScope } = require('../policies/recordAccess')
const { isEnabled } = require('../utils/accountLifecycle')
const { readPositiveId } = require('../utils/formNumbers')

const summary = ['id', 'date', 'subject']
const order = [['createdAt', 'DESC'], ['id', 'DESC']]

async function getRecentMeetings(limit, viewer) {
  const where = recordWhere(await getRecordScope(viewer))
  if (!where) return []
  return Meeting.findAll({ attributes: summary, where, raw: true, limit, order })
}

async function getMeetingsPage({ offset, limit, viewer }) {
  const where = recordWhere(await getRecordScope(viewer))
  if (!where) return { rows: [], count: 0 }
  return Meeting.findAndCountAll({ attributes: summary, where, raw: true, offset, limit, order })
}

async function getMeetingDetails(meetingId, viewer) {
  const id = readPositiveId(meetingId)
  if (!Number.isSafeInteger(id)) return null
  const where = recordWhere(await getRecordScope(viewer), { id })
  if (!where) return null
  return Meeting.findOne({ where, raw: true, nest: true, include: [{ model: Teacher, attributes: ['name'], include: [getTeacherAccountInclude()], required: false }] })
}

async function getMeetingAuthor(viewer) {
  // 舊 schema 必須具有唯一教師關聯；管理員無 Teacher 的主持功能在會議改版加入。
  if (!isEnabled(viewer)) return null
  const rows = await Teacher.findAll({ attributes: ['id', 'name'], raw: true, nest: true, where: { UserId: viewer.id }, include: [getTeacherAccountInclude()], limit: 2 })
  return rows.length === 1 ? rows[0] : null
}

async function createMeeting({ viewer, date, subject, content, attachments = [], richText = false }) {
  if (!isEnabled(viewer)) return false
  return sequelize.transaction(async transaction => {
    const locked = { transaction, lock: transaction.LOCK.UPDATE }
    const user = await User.findByPk(viewer.id, { ...locked, attributes: ['id', 'isActive', 'sessionVersion'], raw: true })
    if (!isEnabled(user) || user.sessionVersion !== viewer.sessionVersion) return false
    const teachers = await Teacher.findAll({ ...locked, attributes: ['id'], where: { UserId: user.id }, limit: 2, raw: true })
    if (teachers.length !== 1) return false
    return createSchoolRecord(Meeting, { date, subject, content, richText, TeacherId: teachers[0].id }, attachments, transaction)
  })
}

module.exports = { getRecentMeetings, getMeetingsPage, getMeetingDetails, getMeetingAuthor, createMeeting }
