const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
// 只顯示正式場次日誌；舊資料保留供歷史資格核對。
const { Op } = require('sequelize')
const { Course, Calendar, Diary, Teacher, User, RecordAttachment, AuditLog, sequelize } = require('../models')
const { createSchoolRecord } = require('./recordAttachmentService')
const { getTeacherAccountInclude } = require('./teacherService')
const { recordWhere, getRecordScope } = require('../policies/recordAccess')
const { readPositiveId, readNonNegativeInt32 } = require('../utils/formNumbers')
const { uniqueEndedSession } = require('../utils/legacyDiaryEligibility')
const { getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')
const { accountLabel } = require('../utils/accountLabel')
const { validMeeting, validReferences, attachmentPlan } = require('./meetingRules')
const { canWriteSessionDiary } = require('./diaryRules')

const summary = ['id', 'date', 'subject', 'CourseId', 'CalendarId', 'TeacherId', 'version']
const formalWhere = () => ({ deletedAt: null, CalendarId: { [Op.ne]: null } })
const teacherLabel = teacher => accountLabel({name:teacher?.name,userNo:teacher?.User?.userNo,id:teacher?.UserId})
const sessionTime = session => session ? `${formatTaipeiDateTime(session.startAt) || '待核對'} – ${formatTaipeiDateTime(session.endAt) || '待核對'}${session.sessionKind==='standalone_makeup'?'（獨立補課）':''}` : '待核對'
const order = [['createdAt', 'DESC'], ['id', 'DESC']]
const courseDiaryOrder = [['date','DESC'],['id','DESC']]
const statuses = ['scheduled', 'completed']
function courseInclude() { return { model: Course, attributes: ['id', 'courseNo', 'name'], required: false } }
function diaryAuthorInclude() { return { model: Teacher, attributes: ['name', 'UserId'], include: [getTeacherAccountInclude()], required: false } }

async function getRecentDiaries(limit, viewer) {
  const where = recordWhere(await getRecordScope(viewer), formalWhere())
  if (!where) return []
  return Diary.findAll({ attributes: summary, where, raw: true, nest: true, limit, include: [courseInclude()], order })
}

// 日誌入口共用同一查閱條件；課程行事曆的授權不等同於日誌授權。
async function diaryCourseAccessWhere(scope, courseIds) {
  if (!scope || (!scope.admin && (!Number.isSafeInteger(scope.teacherId) || scope.teacherId < 1))) return null
  const restricted = courseIds ? { id: { [Op.in]: courseIds } } : {}
  if (scope.admin) return restricted
  const inCourses = courseIds ? { CourseId: { [Op.in]: courseIds } } : {}
  const [own, sessions] = await Promise.all([
    Diary.findAll({attributes:['CourseId'],where:recordWhere(scope,{...formalWhere(),...inCourses}),group:['CourseId'],raw:true}),
    Calendar.findAll({attributes:['CourseId'],where:{...inCourses,TeacherId:scope.teacherId,status:{[Op.in]:statuses},startAt:{[Op.ne]:null},endAt:{[Op.lte]:new Date()},[Op.and]:[sequelize.where(sequelize.col('startAt'),{[Op.lt]:sequelize.col('endAt')})]},group:['CourseId'],raw:true})
  ])
  return {...restricted,[Op.or]:[{TeacherId:scope.teacherId},{id:{[Op.in]:own.map(r=>r.CourseId).filter(Number.isSafeInteger)}},{isActive:true,id:{[Op.in]:sessions.map(r=>r.CourseId).filter(Number.isSafeInteger)}}]}
}

async function getReadableDiaryCourseIds(scope, courseIds) {
  if (courseIds?.length === 0) return new Set()
  const where = await diaryCourseAccessWhere(scope, courseIds)
  if (!where) return new Set()
  const rows = await Course.findAll({attributes:['id'],where,raw:true})
  return new Set(rows.map(row=>row.id))
}

async function getDiaryCourseDirectory({ offset, limit, viewer, q = '', status = 'all' }) {
  const scope = await getRecordScope(viewer)
  const access = await diaryCourseAccessWhere(scope)
  if (!access) return { rows: [], count: 0 }
  const where = {}
  const conditions = []
  if (status !== 'all') where.isActive = status === 'active'
  if (!scope.admin) conditions.push(access)
  if (q) {
    // LOCATE treats %, _ and backslashes literally instead of SQL wildcards.
    conditions.push({[Op.or]:['Course.name','Course.courseNo','Teacher.name','Teacher->User.userNo'].map(column=>sequelize.where(sequelize.fn('LOCATE',q,sequelize.col(column)),{[Op.gt]:0}))})
  }
  if (conditions.length) where[Op.and]=conditions
  const {rows,count}=await Course.findAndCountAll({attributes:['id','courseNo','name','isActive','TeacherId'],where,include:[{model:Teacher,attributes:['name','UserId'],include:[getTeacherAccountInclude()],required:false}],raw:true,nest:true,order:[['id','ASC']],offset,limit})
  const counts=rows.length ? await Diary.findAll({attributes:['CourseId',[sequelize.fn('COUNT',sequelize.col('id')),'diaryCount']],where:recordWhere(scope,{...formalWhere(),CourseId:{[Op.in]:rows.map(r=>r.id)}}),group:['CourseId'],raw:true}) : []
  const byCourse=new Map(counts.map(row=>[row.CourseId,Number(row.diaryCount)]))
  return {count,rows:rows.map(row=>({...row,teacherLabel:teacherLabel(row.Teacher),diaryCount:byCourse.get(row.id)||0}))}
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
  const where = recordWhere(scope, { ...formalWhere(), CourseId: courseId })
  if (!where) return null
  const course = await Course.findByPk(courseId, { attributes: ['id', 'courseNo', 'name', 'TeacherId', 'isActive'], raw: true })
  if (!course) return null
  const diaries = await Diary.findAndCountAll({ attributes: summary, where, raw: true, nest: true, include: [diaryAuthorInclude()], offset, limit, order:courseDiaryOrder })
  const hasSession = !scope.admin && Boolean(course.isActive) && await hasEndedSession(courseId, scope.teacherId)
  if (!scope.admin && !diaries.count && !hasSession && course.TeacherId !== scope.teacherId) return null
  const canCreate = hasSession && (await eligibleSessions(courseId,scope.teacherId)).length > 0
  const sessions = diaries.rows.length ? await Calendar.findAll({where:{id:{[Op.in]:diaries.rows.map(row=>row.CalendarId)},CourseId:courseId},raw:true}) : []
  const byId=new Map(sessions.map(session=>[session.id,session]))
  return { course, diaries:{...diaries,rows:diaries.rows.map(row=>({...row,teacherLabel:teacherLabel(row.Teacher),sessionLabel:sessionTime(byId.get(row.CalendarId)),canEdit:canWriteSessionDiary(scope,course,byId.get(row.CalendarId),row),canViewHistory:scope.admin===true}))}, canCreate }
}

async function getDiaryDetails({ courseId, diaryId, viewer }) {
  const id = readPositiveId(diaryId)
  const course = readPositiveId(courseId)
  if (![id, course].every(Number.isSafeInteger)) return null
  const where = recordWhere(await getRecordScope(viewer), { ...formalWhere(), id, CourseId: course })
  if (!where) return null
  const diary = await Diary.findOne({ where, raw: true, nest: true, include: [diaryAuthorInclude()] })
  if (!diary || !diary.CalendarId) return null
  const [session, sourceCourse, scope] = await Promise.all([Calendar.findByPk(diary.CalendarId, { raw: true }), Course.findByPk(course, { raw: true }), getRecordScope(viewer)])
  return { ...diary, course:sourceCourse, teacherLabel:teacherLabel(diary.Teacher), sessionLabel:sessionTime(session?.CourseId===course?session:null), canEdit: canWriteSessionDiary(scope, sourceCourse, session, diary) }
}

async function getCreateDiaryFormData({ courseId, viewer }) {
  const id = readPositiveId(courseId)
  if (!Number.isSafeInteger(id)) return null
  const scope = await getRecordScope(viewer)
  if (!scope || scope.admin || !await hasEndedSession(id, scope.teacherId)) return null
  const course = await Course.findOne({ attributes: ['id', 'courseNo', 'name'], raw: true, where: { id, isActive: true } })
  if (!course) return null
  const teacher=await Teacher.findByPk(scope.teacherId,{attributes:['name','UserId'],include:[getTeacherAccountInclude()],raw:true,nest:true})
  return { ...course, teacherLabel:teacherLabel(teacher), sessions:await eligibleSessions(id,scope.teacherId) }
}

async function eligibleSessions(courseId, teacherId) {
  const sessions = await Calendar.findAll({ attributes: ['id','startAt','endAt','status','sessionKind'], where: { CourseId:courseId, TeacherId:teacherId, status: { [Op.in]: statuses }, endAt: { [Op.lte]: new Date() } }, raw: true, order: [['startAt','DESC'],['id','DESC']] })
  const existing = await Diary.findAll({ attributes: ['CalendarId','date','TeacherId'], where: { CourseId:courseId, deletedAt: null }, raw: true })
  return sessions.filter(s=>s.startAt instanceof Date && uniqueEndedSession([s],getTaipeiDate(s.startAt)) && !existing.some(d=>d.CalendarId===s.id || (d.CalendarId==null&&d.TeacherId===teacherId&&d.date===getTaipeiDate(s.startAt)))).map(s=>({id:s.id,label:sessionTime(s)}))
}

async function writeDiary({ courseId, calendarId, diaryId, version, viewer, subject, content, attachments = [], richText = false, replace = false, removedAttachmentIds, remove = false }) {
  const id = readPositiveId(courseId)
  const creating = diaryId === undefined
  const sessionId = creating ? readPositiveId(calendarId) : null
  const entryId = creating ? null : readPositiveId(diaryId)
  const expected = creating ? 0 : readNonNegativeInt32(version)
  const scope = await getRecordScope(viewer)
  if (!Number.isSafeInteger(id) || !scope || scope.admin || (creating ? !Number.isSafeInteger(sessionId) : (!Number.isSafeInteger(entryId) || !Number.isSafeInteger(expected) || expected>=2147483647))) return false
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
    const oldFiles = creating ? [] : await RecordAttachment.findAll({ ...locked, attributes: ['id','mime','name'], where: { DiaryId: entryId, MeetingId: null, retiredAt: null }, raw: true, order: [['id','ASC']] })
    const values = { date, subject, content, richText }
    const plan = remove ? null : attachmentPlan(oldFiles, attachments, { creating, replace, removedAttachmentIds })
    if (!remove && (!validMeeting(values) || !plan || !validReferences(content,richText,plan.active))) return false
    const before = diary ? { ...diary.get({plain:true}), attachments:oldFiles.map(f=>f.id), attachmentNames:oldFiles.map(f=>({id:f.id,name:f.name})) } : null
    let saved = diary
    if (creating) saved=await createSchoolRecord(Diary,{...values,TeacherId:current.teacherId,CourseId:id,CalendarId:session.id},attachments,transaction)
    else if(remove) await saved.update({deletedAt:new Date(),version:expected+1},{transaction})
    else {
      await saved.update({...values,version:expected+1},{transaction})
      if (plan.retired.length) await RecordAttachment.update({retiredAt:new Date()},{where:{id:plan.retired.map(file=>file.id),DiaryId:entryId,MeetingId:null,retiredAt:null},transaction})
      for(const file of attachments) await RecordAttachment.create({...file,DiaryId:entryId},{transaction})
    }
    const files=await RecordAttachment.findAll({attributes:['id','name'],where:{DiaryId:saved.id,MeetingId:null,retiredAt:null},transaction,raw:true,order:[['id','ASC']]})
    await AuditLog.create({actorId:user.id,entityType:'diary',entityId:saved.id,action:creating?'create':remove?'delete':'update',before,after:{...saved.get({plain:true}),attachments:files.map(f=>f.id),attachmentNames:files.map(f=>({id:f.id,name:f.name}))},reason:null},{transaction})
    return saved
  })
}
const createDiary = input => writeDiary(input)
const updateDiary = input => writeDiary(input)
const deleteDiary = input => writeDiary({...input,remove:true})
module.exports = { getRecentDiaries, getReadableDiaryCourseIds, getDiaryCourseDirectory, getCourseDiariesPage, getDiaryDetails, getCreateDiaryFormData, createDiary, updateDiary, deleteDiary }
