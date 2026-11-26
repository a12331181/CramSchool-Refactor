// 日誌未具有 CalendarId 前保留舊資料並採保守授權；第 9 階段完成正式場次關聯。
const { Op } = require('sequelize')
const { Course, Calendar, Diary, Teacher, User, sequelize } = require('../models')
const { createSchoolRecord } = require('./recordAttachmentService')
const { getTeacherAccountInclude } = require('./teacherService')
const { recordWhere, getRecordScope } = require('../policies/recordAccess')
const { readPositiveId } = require('../utils/formNumbers')
const { diaryDateRange, uniqueEndedSession } = require('../utils/legacyDiaryEligibility')

const summary = ['id', 'date', 'subject', 'CourseId']
const order = [['createdAt', 'DESC'], ['id', 'DESC']]
const statuses = ['scheduled', 'completed']
function courseInclude() { return { model: Course, attributes: ['id', 'courseNo', 'name'], required: false } }
function diaryAuthorInclude() { return { model: Teacher, attributes: ['name', 'UserId'], include: [getTeacherAccountInclude()], required: false } }

async function getRecentDiaries(limit, viewer) {
  const where = recordWhere(await getRecordScope(viewer))
  if (!where) return []
  return Diary.findAll({ attributes: summary, where, raw: true, nest: true, limit, include: [courseInclude()], order })
}

async function getDiariesPage({ offset, limit, viewer }) {
  const where = recordWhere(await getRecordScope(viewer))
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
  const where = recordWhere(scope, { CourseId: courseId })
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
  const where = recordWhere(await getRecordScope(viewer), { id, CourseId: course })
  if (!where) return null
  return Diary.findOne({ where, raw: true, nest: true, include: [diaryAuthorInclude()] })
}

async function getCreateDiaryFormData({ courseId, viewer }) {
  const id = readPositiveId(courseId)
  if (!Number.isSafeInteger(id)) return null
  const scope = await getRecordScope(viewer)
  if (!scope || scope.admin || !await hasEndedSession(id, scope.teacherId)) return null
  return Course.findOne({ attributes: ['id', 'courseNo', 'name'], raw: true, where: { id, isActive: true } })
}

async function createDiary({ courseId, viewer, date, subject, content, attachments = [], richText = false }) {
  const id = readPositiveId(courseId)
  const range = diaryDateRange(date)
  const scope = await getRecordScope(viewer)
  if (!Number.isSafeInteger(id) || !range || !scope || scope.admin) return false
  return sequelize.transaction(async transaction => {
    // 與現有排課入口共用鎖，並在鎖內重新核對課程、教師及實際授課場次。
    const [locks] = await sequelize.query('SELECT id FROM ScheduleWrites WHERE id = 1 FOR UPDATE', { transaction })
    if (locks.length !== 1) throw Error('排課交易鎖尚未初始化。')
    const locked = { transaction, lock: transaction.LOCK.UPDATE }
    const course = await Course.findOne({ ...locked, attributes: ['id'], where: { id, isActive: true } })
    if (!course) return false
    const user = await User.findByPk(viewer.id, { ...locked, attributes: ['id', 'isAdmin', 'isActive', 'sessionVersion'], raw: true })
    if (!user || user.sessionVersion !== viewer.sessionVersion) return false
    const current = await getRecordScope(user, { transaction, lock: transaction.LOCK.UPDATE })
    if (!current || current.admin || current.teacherId !== scope.teacherId) return false
    const rows = await Calendar.findAll({ ...locked, attributes: ['id', 'startAt', 'endAt', 'status'], where: {
      CourseId: id, TeacherId: current.teacherId, status: { [Op.in]: statuses }, startAt: { [Op.gte]: range.start, [Op.lt]: range.end }
    }, limit: 2, order: [['id', 'ASC']], raw: true })
    if (!uniqueEndedSession(rows, date)) return false
    if (await Diary.findOne({ ...locked, attributes: ['id'], where: { CourseId: id, TeacherId: current.teacherId, date } })) return false
    return createSchoolRecord(Diary, { date, subject, content, richText, TeacherId: current.teacherId, CourseId: id }, attachments, transaction)
  })
}

module.exports = { getRecentDiaries, getDiariesPage, getCourseDiariesPage, getDiaryDetails, getCreateDiaryFormData, createDiary }
