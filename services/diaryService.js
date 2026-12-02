const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
// 正式場次日誌與舊日期日誌分流；舊資料維持唯讀。
const { Op } = require('sequelize')
const { Course, Calendar, Diary, Teacher, User, RecordAttachment, AuditLog, sequelize } = require('../models')
const { createSchoolRecord } = require('./recordAttachmentService')
const { getTeacherAccountInclude } = require('./teacherService')
const { recordWhere, getRecordScope } = require('../policies/recordAccess')
const { readPositiveId, readNonNegativeInt32 } = require('../utils/formNumbers')
const { uniqueEndedSession } = require('../utils/legacyDiaryEligibility')
const { getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')
const { readReason } = require('../utils/accountLifecycle')
const { validMeeting, validReferences } = require('./meetingRules')
const { canWriteSessionDiary } = require('./diaryRules')

const summary = ['id', 'date', 'subject', 'CourseId']
const order = [['createdAt', 'DESC'], ['id', 'DESC']]
const statuses = ['scheduled', 'completed']
function courseInclude() { return { model: Course, attributes: ['id', 'courseNo', 'name'], required: false } }
function diaryAuthorInclude() { return { model: Teacher, attributes: ['name', 'UserId'], include: [getTeacherAccountInclude()], required: false } }

async function getRecentDiaries(limit, viewer) {
  const where = recordWhere(await getRecordScope(viewer), { deletedAt: null })
  if (!where) return []
  return Diary.findAll({ attributes: summary, where, raw: true, nest: true, limit, include: [courseInclude()], order })
}

async function getDiariesPage({ offset, limit, viewer }) {
  const where = recordWhere(await getRecordScope(viewer), { deletedAt: null })
  if (!where) return { rows: [], count: 0 }
  return Diary.findAndCountAll({ attributes: summary, where, raw: true, nest: true, include: [courseInclude(), diaryAuthorInclude()], offset, limit, order })
}

async function hasEndedSession(courseId, teacherId) {
  const row = await Calendar.findOne({ attributes: ['id'], where: {
    CourseId: courseId, TeacherId: teacherId, status: { [Op.in]: statuses },
    startAt: { [Op.ne]: null }, endAt: { [Op.lte]: new Date() },
    [Op.and]: [sequelize.where(sequelize.col('startAt'), { [Op.lt]: sequelize.col('endAt') })]
  }, raw: true })
  return Boolean(row)
}

async function getCourseDiariesPage({ courseId, offset, limit, viewer }) {
  const scope = await getRecordScope(viewer)
  const where = recordWhere(scope, { CourseId: courseId, deletedAt: null })
  if (!where) return null
  const course = await Course.findByPk(courseId, { attributes: ['id', 'courseNo', 'name', 'TeacherId', 'isActive'], raw: true })
  if (!course) return null
  const diaries = await Diary.findAndCountAll({ attributes: summary, where, raw: true, offset, limit, order })
  const canCreate = !scope.admin && Boolean(course.isActive) && await hasEndedSession(courseId, scope.teacherId)
  if (!scope.admin && !diaries.count && !canCreate && course.TeacherId !== scope.teacherId) return null
  return { course: { id: course.id, courseNo: course.courseNo, name: course.name }, diaries, canCreate }
}

async function getDiaryDetails({ courseId, diaryId, viewer }) {
  const id = readPositiveId(diaryId)
  const course = readPositiveId(courseId)
  if (![id, course].every(Number.isSafeInteger)) return null
  const where = recordWhere(await getRecordScope(viewer), { id, CourseId: course, deletedAt: null })
  if (!where) return null
  const diary = await Diary.findOne({ where, raw: true, nest: true, include: [diaryAuthorInclude()] })
  if (!diary || !diary.CalendarId) return diary
  const [session, sourceCourse, scope] = await Promise.all([Calendar.findByPk(diary.CalendarId, { raw: true }), Course.findByPk(course, { raw: true }), getRecordScope(viewer)])
  return { ...diary, canEdit: canWriteSessionDiary(scope, sourceCourse, session, diary) }
}

async function getCreateDiaryFormData({ courseId, viewer }) {
  const id = readPositiveId(courseId)
  if (!Number.isSafeInteger(id)) return null
  const scope = await getRecordScope(viewer)
  if (!scope || scope.admin || !await hasEndedSession(id, scope.teacherId)) return null
  const course = await Course.findOne({ attributes: ['id', 'courseNo', 'name'], raw: true, where: { id, isActive: true } })
  if (!course) return null
  const sessions = await Calendar.findAll({ attributes: ['id','startAt','endAt','status','sessionKind'], where: { CourseId: id, TeacherId: scope.teacherId, status: { [Op.in]: statuses }, endAt: { [Op.lte]: new Date() } }, raw: true, order: [['startAt','DESC'],['id','DESC']] })
  const existing = await Diary.findAll({ attributes: ['CalendarId','date'], where: { CourseId: id, TeacherId: scope.teacherId, deletedAt: null }, raw: true })
  return { ...course, sessions: sessions.filter(s=>s.startAt instanceof Date && uniqueEndedSession([s],getTaipeiDate(s.startAt)) && !existing.some(d=>d.CalendarId===s.id || (d.CalendarId==null&&d.date===getTaipeiDate(s.startAt)))).map(s=>({id:s.id,label:`${formatTaipeiDateTime(s.startAt)} – ${formatTaipeiDateTime(s.endAt)}${s.sessionKind==='standalone_makeup'?'（獨立補課）':''}`})) }
}

async function writeDiary({ courseId, calendarId, diaryId, version, viewer, subject, content, attachments = [], richText = false, reason, replace = false, remove = false }) {
  const id = readPositiveId(courseId)
  const creating = diaryId === undefined
  const sessionId = creating ? readPositiveId(calendarId) : null
  const entryId = creating ? null : readPositiveId(diaryId)
  const expected = creating ? 0 : readNonNegativeInt32(version)
  const scope = await getRecordScope(viewer)
  if (!Number.isSafeInteger(id) || !scope || scope.admin || (creating ? !Number.isSafeInteger(sessionId) : (!Number.isSafeInteger(entryId) || !Number.isSafeInteger(expected) || expected>=2147483647 || !readReason(reason)))) return false
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const locked = { transaction, lock: transaction.LOCK.UPDATE }
    const user = await User.findByPk(viewer.id, { ...locked, attributes: ['id','isAdmin','isActive','sessionVersion'], raw: true })
    if (!user || user.sessionVersion !== viewer.sessionVersion) return false
    const current = await getRecordScope(user, locked)
    const course = await Course.findOne({ ...locked, attributes: ['id','isActive'], where: { id, isActive: true }, raw: true })
    if (!course || !current || current.admin || current.teacherId!==scope.teacherId) return false
    const diary = creating ? null : await Diary.findByPk(entryId, locked)
    if (!creating && (!diary || diary.CourseId!==id || diary.version!==expected || !diary.CalendarId)) return false
    const session = await Calendar.findOne({ ...locked, where: { id: creating ? sessionId : diary.CalendarId, CourseId: id }, raw: true })
    if (!canWriteSessionDiary(current, course, session, diary)) return false
    const date = getTaipeiDate(session.startAt)
    if (creating && (await Diary.findOne({ ...locked, where: { CalendarId: session.id, deletedAt: null } }) || await Diary.findOne({ ...locked, where: { CourseId: id, TeacherId: current.teacherId, CalendarId: null, date, deletedAt: null } }))) return false
    const oldFiles = creating ? [] : await RecordAttachment.findAll({ ...locked, attributes: ['id','mime'], where: { DiaryId: entryId, MeetingId: null, retiredAt: null }, raw: true, order: [['id','ASC']] })
    const values = { date, subject, content, richText }
    if (!remove && (!validMeeting(values) || attachments.length>3 || (!creating&&!replace&&attachments.length) || !validReferences(content,richText,creating||replace?attachments:oldFiles))) return false
    const before = diary ? { ...diary.get({plain:true}), attachments:oldFiles.map(f=>f.id) } : null
    let saved = diary
    if (creating) saved=await createSchoolRecord(Diary,{...values,TeacherId:current.teacherId,CourseId:id,CalendarId:session.id},attachments,transaction)
    else if(remove) await saved.update({deletedAt:new Date(),version:expected+1},{transaction})
    else {
      await saved.update({...values,version:expected+1},{transaction})
      if(replace){
        await RecordAttachment.update({retiredAt:new Date()},{where:{DiaryId:entryId,MeetingId:null,retiredAt:null},transaction})
        for(const file of attachments) await RecordAttachment.create({...file,DiaryId:entryId},{transaction})
      }
    }
    const files=await RecordAttachment.findAll({attributes:['id'],where:{DiaryId:saved.id,MeetingId:null,retiredAt:null},transaction,raw:true})
    await AuditLog.create({actorId:user.id,entityType:'diary',entityId:saved.id,action:creating?'create':remove?'delete':'update',before,after:{...saved.get({plain:true}),attachments:files.map(f=>f.id)},reason:creating?null:readReason(reason)},{transaction})
    return saved
  })
}
const createDiary = input => writeDiary(input)
const updateDiary = input => writeDiary(input)
const deleteDiary = input => writeDiary({...input,remove:true})
module.exports = { getRecentDiaries, getDiariesPage, getCourseDiariesPage, getDiaryDetails, getCreateDiaryFormData, createDiary, updateDiary, deleteDiary }
