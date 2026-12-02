const models = require('../models')
const { Meeting, MeetingParticipant, Teacher, User, RecordAttachment, AuditLog, sequelize } = models
const { createSchoolRecord } = require('./recordAttachmentService')
const { getTeacherAccountInclude } = require('./teacherService')
const { meetingWhere, canEditMeeting } = require('../policies/recordAccess')
const { isEnabled, isEffectiveAdmin, readReason } = require('../utils/accountLifecycle')
const { readPositiveId, readNonNegativeInt32 } = require('../utils/formNumbers')
const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { participantIds, validMeeting, validReferences } = require('./meetingRules')
const summary = ['id', 'date', 'subject']
const order = [['createdAt', 'DESC'], ['id', 'DESC']]
const scopeWhere = (viewer, where) => meetingWhere(models, viewer, where)
async function getRecentMeetings(limit, viewer) {
  const where = await scopeWhere(viewer)
  return where ? Meeting.findAll({ attributes: summary, where, raw: true, limit, order }) : []
}
async function getMeetingsPage({ offset, limit, viewer }) {
  const where = await scopeWhere(viewer)
  return where ? Meeting.findAndCountAll({ attributes: summary, where, raw: true, offset, limit, order }) : { rows: [], count: 0 }
}
async function getMeetingDetails(meetingId, viewer) {
  const id = readPositiveId(meetingId)
  if (!Number.isSafeInteger(id)) return null
  const where = await scopeWhere(viewer, { id })
  if (!where) return null
  const record = await Meeting.findOne({ where, raw: true, nest: true, include: [{ model: Teacher, attributes: ['name'], include: [getTeacherAccountInclude()], required: false }] })
  if (!record) return record
  const [teacher, members, organizer] = await Promise.all([getMeetingAuthor(viewer), MeetingParticipant.findAll({ where: { MeetingId: id }, raw: true }), record.organizerId == null ? null : User.findByPk(record.organizerId, { attributes: ['id','name'], raw: true })])
  return { ...record, organizerName: organizer?.name, participants: members.map(m=>m.UserId).join(','), canEdit: canEditMeeting(viewer, record, teacher?.id), canDelete: isEffectiveAdmin(viewer) }
}
async function getMeetingAuthor(viewer) {
  if (!isEnabled(viewer)) return null
  const rows = await Teacher.findAll({ attributes: ['id', 'name'], raw: true, nest: true, where: { UserId: viewer.id }, include: [getTeacherAccountInclude()], limit: 2 })
  return rows.length === 1 ? rows[0] : isEffectiveAdmin(viewer) ? { id: null, name: viewer.name } : null
}
async function write({ viewer, meetingId, version, date, subject, content, attachments = [], richText = false, participants = '', reason, replace = false, remove = false }) {
  const creating = meetingId === undefined
  const id = creating ? null : readPositiveId(meetingId)
  const expected = creating ? 0 : readNonNegativeInt32(version)
  const values = { date, subject, content, richText }
  const ids = remove ? [] : participantIds(participants)
  if (!isEnabled(viewer) || (!creating && (!Number.isSafeInteger(id) || !Number.isSafeInteger(expected) || expected >= 2147483647 || !readReason(reason))) || (!remove && (!ids || !validMeeting(values)))) return false
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const locked = { transaction, lock: transaction.LOCK.UPDATE }
    const user = await User.findByPk(viewer.id, { ...locked, attributes: ['id','isAdmin','isActive','sessionVersion'], raw: true })
    if (!isEnabled(user) || user.sessionVersion !== viewer.sessionVersion) return false
    const teachers = await Teacher.findAll({ ...locked, attributes: ['id'], where: { UserId: user.id }, limit: 2, raw: true })
    const teacherId = teachers.length === 1 ? teachers[0].id : null
    if (creating && teacherId == null && !isEffectiveAdmin(user)) return false
    const record = creating ? null : await Meeting.findByPk(id, locked)
    if (!creating && (!canEditMeeting(user, record, teacherId) || record.version !== expected || (remove && !isEffectiveAdmin(user)))) return false
    const oldFiles = creating ? [] : await RecordAttachment.findAll({ ...locked, attributes: ['id','mime'], where: { MeetingId: id, DiaryId: null, retiredAt: null }, order: [['id','ASC']], raw: true })
    const oldMembers = creating ? [] : await MeetingParticipant.findAll({ ...locked, where: { MeetingId: id }, raw: true })
    if (!remove) {
      const users = await User.findAll({ attributes: ['id'], where: { id: ids, isActive: true }, transaction, raw: true })
      if (users.length !== ids.length || attachments.length > 3 || (!creating && !replace && attachments.length) || !validReferences(content, richText, creating || replace ? attachments : oldFiles)) return false
    }
    const before = record ? { ...record.get({ plain: true }), attachments: oldFiles.map(f=>f.id), participants: oldMembers.map(m=>m.UserId) } : null
    let saved = record
    if (creating) saved = await createSchoolRecord(Meeting, { ...values, TeacherId: teacherId, organizerId: user.id }, attachments, transaction)
    else if (remove) await saved.update({ deletedAt: new Date(), version: expected + 1 }, { transaction })
    else {
      await saved.update({ ...values, version: expected + 1 }, { transaction })
      if (replace) {
        await RecordAttachment.update({ retiredAt: new Date() }, { where: { MeetingId: id, DiaryId: null, retiredAt: null }, transaction })
        for (const file of attachments) await RecordAttachment.create({ ...file, MeetingId: id }, { transaction })
      }
      await MeetingParticipant.destroy({ where: { MeetingId: id }, transaction })
    }
    if (!remove) for (const UserId of ids) await MeetingParticipant.create({ MeetingId: saved.id, UserId }, { transaction })
    const files = await RecordAttachment.findAll({ attributes: ['id'], where: { MeetingId: saved.id, DiaryId: null, retiredAt: null }, transaction, raw: true })
    await AuditLog.create({ actorId: user.id, entityType: 'meeting', entityId: saved.id, action: creating ? 'create' : remove ? 'delete' : 'update', before, after: { ...saved.get({ plain: true }), attachments: files.map(f=>f.id), participants: remove ? oldMembers.map(m=>m.UserId) : ids }, reason: creating ? null : readReason(reason) }, { transaction })
    return saved
  })
}
const createMeeting = input => write(input)
const updateMeeting = input => write(input)
const deleteMeeting = input => write({ ...input, remove: true })
async function getParticipantOptions() { return User.findAll({ attributes: ['id','name','userNo'], where: { isActive: true }, order: [['id','ASC']], raw: true }) }
module.exports = { getParticipantOptions, getRecentMeetings, getMeetingsPage, getMeetingDetails, getMeetingAuthor, createMeeting, updateMeeting, deleteMeeting }
