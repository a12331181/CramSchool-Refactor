const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
// 維護學生資料，查詢學生、修課及出缺席記錄。

const { Op } = require('sequelize')

const {Student, Course, Enrollment, SessionEnrollmentGrant, Calendar, Attend, LegacyTuition, TuitionBill, MakeupAttempt, TuitionCourseClaim, TuitionPaymentGroup, User, Teacher, AuditLog, sequelize} = require('../models')

const COURSE_SESSION_STATUS = require('../constants/courseSessionStatus')
const ENROLLMENT_STATUS = require('../constants/enrollmentStatus')
const STUDENT_STATUS = require('../constants/studentStatus')

const { loadSessionGrantRows, mergeSessionGrants } = require('./sessionEnrollmentGrantRules')
const { getConfirmedSessionEnrollment, candidateEnrollments, validInstant, ENROLLMENT_PERIOD_FIELDS, enrollmentPeriod } = require('./courseSessionEnrollmentRules')
const { classifyStudentAttendance, isOverdueAttendance } = require('./studentAttendanceState')
const { isTaipeiDateKey } = require('../utils/date')
const { discardUnusedProfileImage } = require('./profileImageService')
const { allocateStudentNo, ReferenceNumberExhaustedError } = require('./referenceNumberService')

const { currentMemberships } = require('./currentEnrollmentRules')
const { studentAccess, studentFields, projectStudent } = require('../policies/studentAccess')
const { isEffectiveAdmin, readReason } = require('../utils/accountLifecycle')
const { lockStudentActor, canWriteTeachingNote } = require('./studentWriteAccess')
const { studentAuditDiff, normalizeStudentNote } = require('./studentAuditRules')
const { studentDeletionReasons } = require('./studentDeletionRules')
const deletionModels = { TuitionBill, Attend, LegacyTuition, Enrollment, SessionEnrollmentGrant, MakeupAttempt, TuitionCourseClaim, TuitionPaymentGroup, AuditLog }
const { duplicateCandidates, duplicateToken, matchesDuplicateToken } = require('./studentDuplicateRules')
const { normalizeStudentProfile, MAX_VERSION } = require('./studentProfileRules')

function getStudentReference(studentId, transaction) {
  return Student.findByPk(studentId, { attributes: ['id', 'studentNo', 'name'], raw: true, transaction })
}

async function getStudentDetails(studentId, scope) {
  if (!scope || !require('../policies/resourceScope').canReadStudent(scope, studentId)) return null
  const access = studentAccess(scope, studentId)
  const retained = !scope.admin && (scope.leftMakeupPairs || []).filter(p=>p.StudentId===studentId)
  if(retained?.length){
    const row=await Student.findOne({attributes:studentFields('session'),where:{id:studentId,status:STUDENT_STATUS.LEFT},raw:true})
    if(!row)return null
    if(typeof row.image==='string'&&!row.image.startsWith('/upload/'))row.image=null
    return {student:projectStudent(row,'session'),enrolledCourses:[],ownerProfile:false,retainedMakeup:true,makeupSessions:retained.map(p=>({courseId:p.CourseId,calendarId:p.calendarId,start:require('../utils/date').formatTaipeiDateTime(p.startAt)}))}
  }
  const allowedCourses = require('../policies/resourceScope').studentCourseIds(scope, studentId)
  const student = await Student.findOne({
    attributes: studentFields(access),
    include: [{
      model: Course, as: 'EnrolledCourses', attributes: ['id', 'courseNo', 'name'], through: { attributes: [] }, where: { isActive: true, ...(scope.admin ? {} : { id: allowedCourses }) }, required: false
    }],
    where: {
      id: studentId,
      status: STUDENT_STATUS.ACTIVE
    }
  })

  if (!student) {
    return null
  }

  const { EnrolledCourses: candidates, ...studentData } = student.toJSON()
  const periods = candidates.length ? await Enrollment.findAll({ where: { StudentId: studentId, CourseId: candidates.map(c => c.id) }, raw: true }) : []
  const currentIds = new Set(currentMemberships(periods).map(row => row.CourseId))
  const enrolledCourses = candidates.filter(c => currentIds.has(c.id))
  if (!scope.admin && typeof studentData.image === 'string' && !studentData.image.startsWith('/upload/')) studentData.image = null
  const makeupSessions = (scope.pairs || []).filter(p=>p.StudentId===studentId&&p.verifiedMakeup).map(p=>({courseId:p.CourseId,calendarId:p.calendarId,start:require('../utils/date').formatTaipeiDateTime(p.startAt)}))
  return { student: projectStudent(studentData, access), enrolledCourses, ownerProfile: access === 'owner' || access === 'admin', makeupSessions }
}

function studentSearch(query) {
  if (!query) return {}
  return { [Op.or]: ['name', 'studentNo'].map(column =>
    sequelize.where(sequelize.fn('LOCATE', query, sequelize.col('Student.' + column)), { [Op.gt]: 0 })
  ) }
}

async function getStudentsPage({ page, courseId, pageSize, query: search, scope }) {
  if (!scope) return { rows: [], count: 0, courses: [] }
  const ids = require('../policies/resourceScope').studentIds(scope, courseId)
  const offset = (page - 1) * pageSize

  const query = {
    attributes: ['id', 'studentNo', 'name', 'school', 'grade'],
    raw: true,
    distinct: true,
    where: { status: STUDENT_STATUS.ACTIVE, ...studentSearch(search), ...(scope.admin ? {} : { id: ids }) },
    order: [['studentNo', 'ASC'], ['id', 'ASC']],
    limit: pageSize,
    offset
  }

  if (courseId !== undefined && scope.admin) {
    const course = await Course.findByPk(courseId, { attributes: ['id', 'isActive'], raw: true })
    const periods = course?.isActive ? await Enrollment.findAll({ where: { CourseId: courseId }, raw: true }) : []
    query.where.id = currentMemberships(periods).map(row => row.StudentId)
    query.where.status = STUDENT_STATUS.ACTIVE
  }

  const [result, courses] = await Promise.all([
    Student.findAndCountAll(query),
    Course.findAll({
      attributes: ['id', 'courseNo', 'name'],
      where: { isActive: true, ...(scope.admin ? {} : { id: [...new Set([...scope.pairs,...(scope.leftMakeupPairs || [])].map(p => p.CourseId))] }) },
      order: [['id', 'ASC']],
      raw: true
    })
  ])

  const retainedPairs=(scope.leftMakeupPairs || []).filter(p=>courseId===undefined||p.CourseId===courseId)
  const retainedStudents=retainedPairs.length?await Student.findAll({attributes:['id','name','studentNo','grade'],where:{id:[...new Set(retainedPairs.map(p=>p.StudentId))],status:STUDENT_STATUS.LEFT,...studentSearch(search)},raw:true,order:[['id','ASC']]}):[]
  return {
    rows: result.rows.map(row => scope.admin ? row : projectStudent(row, studentAccess(scope, row.id, courseId))),
    count: result.count,
    courses,
    retainedMakeups:retainedStudents.map(s=>({...s,sessions:retainedPairs.filter(p=>p.StudentId===s.id).map(p=>({courseId:p.CourseId,calendarId:p.calendarId,start:require('../utils/date').formatTaipeiDateTime(p.startAt)}))}))
  }
}

async function getAdminStudentsPage({ page, pageSize, courseId, query: search, status = 'active' }) {
  const now = new Date()
  const where = { ...studentSearch(search), ...(status === 'active' ? {status: STUDENT_STATUS.ACTIVE} : status === 'left' ? {status: STUDENT_STATUS.LEFT} : {}) }
  const courses = await Course.findAll({ attributes: ['id','courseNo','name'], where:{isActive:true}, order:[['id','ASC']], raw:true })
  const courseIds = courses.map(c=>c.id)
  if (courseId !== undefined) {
    const ids = courseId === 'none' ? courseIds : courseIds.filter(id=>id===courseId)
    const periods = ids.length ? await Enrollment.findAll({where:{CourseId:ids},raw:true}) : []
    const members = [...new Set(currentMemberships(periods,now).map(r=>r.StudentId))]
    if(courseId==='none') {
      // Left students have no current enrollment even when legacy data needs review.
      if(members.length) where[Op.and] = [{[Op.or]:[{status:STUDENT_STATUS.LEFT},{id:{[Op.notIn]:members}}]}]
    } else {
      where.id=members
      where[Op.and]=[{status:STUDENT_STATUS.ACTIVE}]
    }
  }
  const [result,all,active,left] = await Promise.all([
    Student.findAndCountAll({attributes:['id','studentNo','name','sex','school','grade','status'],where,order:[['studentNo','ASC'],['id','ASC']],limit:pageSize,offset:(page-1)*pageSize,raw:true}),
    Student.count(),Student.count({where:{status:STUDENT_STATUS.ACTIVE}}),Student.count({where:{status:STUDENT_STATUS.LEFT}})
  ])
  const studentIds = result.rows.filter(r=>r.status===STUDENT_STATUS.ACTIVE).map(r=>r.id)
  const periods = studentIds.length && courseIds.length ? await Enrollment.findAll({where:{StudentId:studentIds,CourseId:courseIds},raw:true}) : []
  const current = currentMemberships(periods,now)
  const names = new Map(courses.map(c=>[c.id,c.name]))
  return {rows:result.rows.map(row=>({...row,currentCourses:current.filter(p=>p.StudentId===row.id).map(p=>names.get(p.CourseId))})),count:result.count,courses,totals:{all,active,left}}
}

async function getAdminStudentDetails(studentId) {
  const student = await Student.findByPk(studentId, {
    attributes: [
      'id',
      'studentNo',
      'name',
      'sex',
      'birth',
      'school',
      'grade',
      'tel',
      'address',
      'image',
      'status',
      'version', 'teachingNote', 'administrativeNote'
    ],
    raw: true
  })

  return student
}

async function updateStudent(studentId, studentData, identity) {
  if (Object.hasOwn(studentData, 'status')) return { updated: false, reason: 'LIFECYCLE_REQUIRED' }

  if (!Number.isInteger(studentData.version) || studentData.version < 0 || studentData.version >= MAX_VERSION) {
    return { updated: false, reason: 'INVALID_VERSION' }
  }
  let previousImage
  const result = await sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const actor = await lockStudentActor(User, transaction, identity)
    if (!isEffectiveAdmin(actor)) return { updated: false, reason: 'FORBIDDEN' }
    const student = await Student.findByPk(studentId, {
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!student) {
      return {
        updated: false,
        reason: 'STUDENT_NOT_FOUND'
      }
    }

    if (student.version !== studentData.version) return { updated: false, reason: 'STALE_VERSION' }
    const profile = normalizeStudentProfile(studentData)
    if (profile.invalid.length) return { updated: false, reason: 'INVALID_PROFILE', fields: profile.invalid }

    const updates = { ...profile.values }
    if (studentData.image !== undefined) updates.image = studentData.image
    for (const key of ['teachingNote', 'administrativeNote']) {
      const note = normalizeStudentNote(studentData[key])
      if (!note.ok) return { updated: false, reason: 'INVALID_PROFILE', fields: [key] }
      if (note.value !== undefined) updates[key] = note.value
    }
    const changed = Object.entries(updates).some(([key,value]) => student[key] !== value)
    if (!changed) return { updated: true, status: student.status, changed: false }
    const reason = readReason(studentData.reason)
    if (student.status === STUDENT_STATUS.LEFT && !reason) return { updated: false, reason: 'REASON_REQUIRED' }
    updates.version = student.version + 1
    const audit = studentAuditDiff(student, updates)
    if (updates.image !== undefined && updates.image !== student.image) previousImage = student.image
    await student.update(updates, {
      transaction
    })

    await AuditLog.create({ actorId: actor.id, entityType: 'Student', entityId: studentId,
      action: 'update', ...audit, reason }, { transaction })
    return { updated: true, status: student.status, changed: true }
  })
  if (result.updated) await discardUnusedProfileImage(previousImage)
  return result
}

// Re-entry changes only the existing student's status. Never restore old enrollments.
async function reactivateStudent(studentId, { version, reason: rawReason, confirm } = {}, identity) {
  const reason = readReason(rawReason)
  if (!reason || confirm !== true) return { updated: false, reason: 'CONFIRMATION_REQUIRED' }
  if (!Number.isInteger(version) || version < 0 || version >= MAX_VERSION) return { updated: false, reason: 'INVALID_VERSION' }
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const actor = await lockStudentActor(User, transaction, identity)
    if (!isEffectiveAdmin(actor)) return { updated: false, reason: 'FORBIDDEN' }
    const lock = { transaction, lock: transaction.LOCK.UPDATE }
    const student = await Student.findByPk(studentId, lock)
    if (!student) return { updated: false, reason: 'STUDENT_NOT_FOUND' }
    if (student.version !== version) return { updated: false, reason: 'STALE_VERSION' }
    if (student.status !== STUDENT_STATUS.LEFT) return { updated: false, reason: 'INVALID_STATUS' }
    const periods = await Enrollment.findAll({ ...lock, raw: true, where: { StudentId: studentId } })
    const now = new Date()
    if (periods.some(row => {
      const period = enrollmentPeriod(row)
      return row.status !== ENROLLMENT_STATUS.ENDED || period.invalid || period.end.at > now
    })) return { updated: false, reason: 'ENROLLMENT_REVIEW' }
    const changes = { status: STUDENT_STATUS.ACTIVE, version: student.version + 1 }
    const audit = studentAuditDiff(student, changes)
    await student.update(changes, { transaction })
    await AuditLog.create({ actorId: actor.id, entityType: 'Student', entityId: studentId, action: 'reentry', ...audit, reason }, { transaction })
    return { updated: true }
  })
}

async function createStudent(studentData, identity) {
  if (studentData.status !== undefined && studentData.status !== STUDENT_STATUS.ACTIVE) {
    return { created: false, reason: 'INVALID_STATUS' }
  }
  const profile = normalizeStudentProfile(studentData)
  if (profile.invalid.length) return { created: false, reason: 'INVALID_PROFILE', fields: profile.invalid }

  const notes = {}
  for (const key of ['teachingNote', 'administrativeNote']) {
    const note = normalizeStudentNote(studentData[key])
    if (!note.ok) return { created: false, reason: 'INVALID_PROFILE', fields: [key] }
    if (note.value !== undefined) notes[key] = note.value
  }
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const actor = await lockStudentActor(User, transaction, identity)
    if (!isEffectiveAdmin(actor)) return { created: false, reason: 'FORBIDDEN' }
    // Serialize create with other student mutations; re-evaluate candidates at submission.
    const rows = await Student.findAll({ attributes: ['id','studentNo','name','birth','grade','tel','status','version'], raw: true, transaction, lock: transaction.LOCK.UPDATE })
    const candidates = duplicateCandidates(profile.values, rows)
    if (candidates.length) {
      const token = duplicateToken(profile.values, candidates, actor.id, rows)
      if (!matchesDuplicateToken(studentData.duplicateConfirmation, token)) return { created: false, reason: 'POSSIBLE_DUPLICATE', candidates, token }
    }
    const studentNo = await allocateStudentNo(transaction)
    const student = await Student.create({
      studentNo,
      ...profile.values,
      ...notes,
      image: studentData.image ?? null,
      status: STUDENT_STATUS.ACTIVE
    }, { transaction })

    const audit = studentAuditDiff({}, { ...profile.values, ...notes, image: studentData.image ?? null, status: STUDENT_STATUS.ACTIVE })
    await AuditLog.create({ actorId: actor.id, entityType: 'Student', entityId: student.id, action: 'create', after: audit.after }, { transaction })
    return { created: true, studentId: student.id, studentNo }
  }).catch(error => {
    if (error instanceof ReferenceNumberExhaustedError) return { created: false, reason: 'STUDENT_NUMBER_EXHAUSTED' }
    throw error
  })
}

async function updateTeachingNote(studentId, input, identity) {
  if (!input || Object.keys(input).some(key => !['teachingNote', 'version', 'reason'].includes(key))) return { updated: false, reason: 'INVALID_PROFILE' }
  const note = normalizeStudentNote(input.teachingNote)
  if (!note.ok || note.value === undefined) return { updated: false, reason: 'INVALID_PROFILE' }
  if (!Number.isInteger(input.version) || input.version < 0 || input.version >= MAX_VERSION) return { updated: false, reason: 'INVALID_VERSION' }
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const actor = await lockStudentActor(User, transaction, identity)
    if (!actor) return { updated: false, reason: 'FORBIDDEN' }
    const student = await Student.findByPk(studentId, { transaction, lock: transaction.LOCK.UPDATE })
    if (!student || !await canWriteTeachingNote({Teacher,Course,Enrollment}, actor, student, transaction)) return { updated: false, reason: 'FORBIDDEN' }
    if (student.version !== input.version) return { updated: false, reason: 'STALE_VERSION' }
    if ((student.teachingNote ?? null) === note.value) return { updated: true, changed: false }
    const reason = readReason(input.reason)
    if (student.status === STUDENT_STATUS.LEFT && !reason) return { updated: false, reason: 'REASON_REQUIRED' }
    const updates = { teachingNote: note.value, version: student.version + 1 }
    const audit = studentAuditDiff(student, updates)
    await student.update(updates, { transaction })
    await AuditLog.create({ actorId: actor.id, entityType: 'Student', entityId: studentId, action: 'update_teaching_note', ...audit, reason }, { transaction })
    return { updated: true, changed: true }
  })
}

async function getStudentDeletionPreview(studentId) {
  const student = await getAdminStudentDetails(studentId)
  if (!student) return null
  const reasons = await studentDeletionReasons(deletionModels, studentId, undefined, student.status)
  return {student, reasons, allowed: reasons.length === 0}
}

async function deleteStudent(studentId, identity, rawReason, expectedVersion) {
  let previousImage
  const reason = readReason(rawReason)
  if (!reason) return { deleted: false, reason: 'REASON_REQUIRED' }
  const result = await sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const actor = await lockStudentActor(User, transaction, identity)
    if (!isEffectiveAdmin(actor)) return { deleted: false, reason: 'FORBIDDEN' }
    const student = await Student.findByPk(studentId, {
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!student) {
      return {
        deleted: false,
        reason: 'STUDENT_NOT_FOUND'
      }
    }

    const reasons = await studentDeletionReasons(deletionModels, studentId, transaction, student.status)
    if (reasons.length) return { deleted: false, reason: reasons[0], reasons }
    if (student.version !== expectedVersion) return { deleted: false, reason: 'STALE_VERSION' }

    previousImage = student.image
    await student.destroy({ transaction })
    await AuditLog.create({ actorId: actor.id, entityType: 'Student', entityId: studentId, action: 'delete', before: { status: student.status, studentNo: student.studentNo }, reason }, { transaction })
    return { deleted: true }
  })
  if (result.deleted) await discardUnusedProfileImage(previousImage)
  return result
}

// The unpaged reader remains available only for independent DB acceptance checks.
// HTTP callers supply a validated page; authorization is based on the full eligible
// history, not on whether the requested page happens to contain a row.
async function getStudentAttendanceHistory({ courseId, studentId, scope, offset, limit }) {
  if (!scope || (!scope.admin && !scope.teacherId)) return null
  const paged = offset !== undefined || limit !== undefined
  if (paged && (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50)) return null
  const owner = studentAccess(scope, studentId, courseId) === 'owner'
  const now = Date.now()
  const where = {
    CourseId: courseId,
    ...(!scope.admin && !owner ? { TeacherId: scope.teacherId } : {}),
    sessionKind: 'regular',
    ...(!scope.admin ? { status: { [Op.in]: Object.values(COURSE_SESSION_STATUS) }, startAt: { [Op.ne]: null }, endAt: { [Op.ne]: null } } : {})
  }
  const query = (transaction, details) => ({
    attributes: ['id', 'CourseId', 'TeacherId', 'version', 'sessionKind', 'startAt', 'endAt', 'date', 'status', ...(details ? ['content'] : [])],
    where,
    include: [{model: Attend, attributes: ['id', 'EnrollmentId', 'status', ...(details ? ['reason'] : [])], where: { StudentId: studentId }, required: false}],
    order: [['startAt', 'DESC'], ['id', 'DESC']], transaction
  })
  async function read(transaction) {
    const [course, student] = await Promise.all([
      Course.findOne({attributes: ['id', 'courseNo', 'name', 'isActive'], where: { id: courseId }, raw: true, transaction}),
      Student.findOne({attributes: ['id', 'studentNo', 'name'], where: { id: studentId }, raw: true, transaction})
    ])
    if (!course || !student) return null
    const enrollments = await Enrollment.findAll({
      attributes: ['id', 'StudentId', 'CourseId', ...ENROLLMENT_PERIOD_FIELDS],
      where: {CourseId: courseId, StudentId: studentId, status: { [Op.in]: [ENROLLMENT_STATUS.ACTIVE, ENROLLMENT_STATUS.ENDED] }},
      raw: true, transaction
    })
    const attends = []
    let count = 0
    async function add(calendars) {
      const grants = await loadSessionGrantRows({SessionEnrollmentGrant,Enrollment},Op,calendars.map(c=>c.id),{studentId,transaction})
      for (const row of collectAttendanceRows(calendars,enrollments,grants,{scope,owner,now})) {
        if (!paged || (count >= offset && attends.length < limit)) attends.push(row)
        count++
      }
    }
    if (!paged) await add(await Calendar.findAll(query(transaction,true)))
    else {
      // Preserve the existing DB ordering (startAt DESC, id DESC), including
      // null legacy timestamps for administrators. Complete joined attendance
      // rows are read before counting, so duplicate evidence is never truncated.
      let cursor = null
      const batchSize = 100
      for (;;) {
        const boundary = !cursor ? null : cursor.startAt === null
          ? {startAt:null,id:{[Op.lt]:cursor.id}}
          : {[Op.or]:[
            {startAt:{[Op.lt]:cursor.startAt}},
            {startAt:cursor.startAt,id:{[Op.lt]:cursor.id}},
            ...(scope.admin?[{startAt:null}]:[])
          ]}
        const calendars = await Calendar.findAll({...query(transaction,false),where:boundary?{[Op.and]:[where,boundary]}:where,limit:batchSize,subQuery:true})
        if (!calendars.length) break
        await add(calendars)
        const last = calendars.at(-1).get({plain:true})
        const next = {startAt:last.startAt,id:last.id}
        if (!Number.isSafeInteger(next.id) || next.id < 1 || (next.startAt !== null && !validInstant(next.startAt)) ||
          (cursor && (cursor.startAt === null ? next.startAt !== null || next.id >= cursor.id : next.startAt !== null && (next.startAt > cursor.startAt || (+next.startAt === +cursor.startAt && next.id >= cursor.id))))) throw new Error('Invalid course attendance history cursor')
        cursor = next
        if (calendars.length < batchSize) break
      }
    }
    if (!scope.admin && !owner && !count) return null
    if (paged) await hydrateAttendanceRows(attends, studentId, where, transaction)
    const policy = require('../policies/resourceScope')
    const canReadRoster = (course.isActive === true || course.isActive === 1) && policy.canReadCourseRoster(scope, courseId)
    return { student, course, attends, count, canReadRoster, canReadProfile: policy.canReadStudent(scope,studentId) }
  }
  return paged ? sequelize.transaction({isolationLevel:'REPEATABLE READ',readOnly:true},read) : read()
}

// Use one projection for teacher history and the administrator's batched workspace.
function collectAttendanceRows(calendars, enrollments, grants, {scope, owner = false, now, pendingOnly = false}) {
  const attends = []
  const periodsByCourse = new Map()
  for (const row of enrollments) {
    if (!periodsByCourse.has(row.CourseId)) periodsByCourse.set(row.CourseId, [])
    periodsByCourse.get(row.CourseId).push(row)
  }
  const grantsByCalendar = new Map()
  for (const grant of grants) {
    if (!grantsByCalendar.has(grant.CalendarId)) grantsByCalendar.set(grant.CalendarId, [])
    grantsByCalendar.get(grant.CalendarId).push(grant)
  }
  for (const calendar of calendars) {
    const plain = calendar.get({ plain: true })
    const { id, startAt, endAt, status: sessionStatus, content } = plain
    const records = Array.isArray(plain.Attends) ? plain.Attends : []
    const timed = validInstant(startAt) && validInstant(endAt) && startAt < endAt
    if (!scope.admin && ((!owner && plain.TeacherId !== scope.teacherId) || !timed || endAt.getTime() > now || sessionStatus === COURSE_SESSION_STATUS.CANCELLED)) continue
    const date = validInstant(startAt) ? startAt : isTaipeiDateKey(plain.date) ? plain.date : null
    const projected = mergeSessionGrants(periodsByCourse.get(plain.CourseId) || [], grantsByCalendar.get(id) || [], plain)
    const candidates = date === null ? [] : candidateEnrollments(projected,date)
    const confirmed = date === null ? null : getConfirmedSessionEnrollment(candidates,date)
    // Do not manufacture a student relationship from an unrelated calendar row.
    if (!records.length && !candidates.length) continue
    const status = classifyStudentAttendance(plain,records,confirmed,now)
    if (!scope.admin && status==='review') continue
    if (!records.length && ['cancelled','not_started'].includes(status)) continue
    if (pendingOnly && status!=='unmarked') continue
    attends.push({calendarId:id,courseId:plain.CourseId,startAt,legacyDate:isTaipeiDateKey(plain.date)?plain.date:null,content,
      status,isOverdue:isOverdueAttendance(plain,status,now),reason:['review','cancelled'].includes(status)?'':records[0]?.reason ?? '',isCancelled:status==='cancelled'})
  }

  return attends
}

async function getAdminWorkspaceAttendance({studentId, viewer, periods, courseIds, now = new Date(), pendingOnly = false}) {
  if (!isEffectiveAdmin(viewer)) return null
  if (!courseIds.length) return []
  const eligiblePeriods = periods.filter(p => p.StudentId === studentId && courseIds.includes(p.CourseId) && [ENROLLMENT_STATUS.ACTIVE, ENROLLMENT_STATUS.ENDED].includes(p.status))
  const calendars = await Calendar.findAll({
    attributes: ['id','CourseId','TeacherId','version','sessionKind','startAt','endAt','date','status',...(!pendingOnly ? ['content'] : [])],
    where: {
      CourseId: { [Op.in]: courseIds }, sessionKind: 'regular',
      ...(pendingOnly ? { status: { [Op.in]: ['scheduled','completed'] }, endAt: { [Op.lte]: now } } : {})
    },
    include: [{model: Attend, attributes: ['id','EnrollmentId','status',...(!pendingOnly ? ['reason'] : [])], where: {StudentId: studentId}, required: false}],
    order: [['startAt','DESC'],['id','DESC']]
  })
  const grants = await loadSessionGrantRows({SessionEnrollmentGrant,Enrollment},Op,calendars.map(c=>c.id),{studentId})
  return collectAttendanceRows(calendars, eligiblePeriods, grants, {scope:{admin:true},now:now.getTime(),pendingOnly})
}

// Keyset scan with bounded SQL batches. All calendar rows of a batch are loaded
// with their full student attendance relation, preserving duplicate detection.
async function getAdminWorkspaceAttendancePage({studentId,viewer,periods,courseIds,now=new Date(),pendingOnly=false,offset=0,limit=20,month='',courseId}={}) {
  if(!isEffectiveAdmin(viewer))return null
  const indexTimes=!pendingOnly&&offset>=100
  const page=require('./studentAttendancePageRules').createAttendancePage({offset,limit,month,courseId,includeRows:!pendingOnly,indexTimes})
  if(!courseIds.length)return page.result()
  const eligiblePeriods=periods.filter(p=>p.StudentId===studentId&&courseIds.includes(p.CourseId)&&[ENROLLMENT_STATUS.ACTIVE,ENROLLMENT_STATUS.ENDED].includes(p.status))
  return sequelize.transaction({isolationLevel:'REPEATABLE READ',readOnly:true},async transaction=>{
    async function scan(add,done=()=>false){
      let cursor=null
      const batchSize=100
      for(;;){
        const calendars=await Calendar.findAll({
          attributes:['id','CourseId','TeacherId','version','sessionKind','startAt','endAt','date','status'],
          where:{CourseId:{[Op.in]:courseIds},sessionKind:'regular',...(cursor!==null?{id:{[Op.lt]:cursor}}:{}),...(pendingOnly?{status:{[Op.in]:['scheduled','completed']},endAt:{[Op.lte]:now}}:{})},
          include:[{model:Attend,attributes:['id','EnrollmentId','status'],where:{StudentId:studentId},required:false}],
          limit:batchSize,subQuery:true,order:[['id','DESC']],transaction
        })
        if(!calendars.length)break
        const grants=await loadSessionGrantRows({SessionEnrollmentGrant,Enrollment},Op,calendars.map(c=>c.id),{studentId,transaction})
        add(collectAttendanceRows(calendars,eligiblePeriods,grants,{scope:{admin:true},now:now.getTime(),pendingOnly}))
        const next=calendars.at(-1).id
        if(!Number.isSafeInteger(next)||next<1||(cursor!==null&&next>=cursor))throw new Error('Invalid attendance history cursor')
        cursor=next
        if(done()||calendars.length<batchSize)break
      }
    }
    await scan(batch=>page.add(batch))
    const result=page.result()
    if(indexTimes){
      const selection=page.selectPage()
      if(!selection.done())await scan(batch=>selection.add(batch),()=>selection.done())
      result.rows=selection.rows()
    }
    if (!result.rows.length) return result
    // Fetch text only for the selected page within the same snapshot.
    await hydrateAttendanceRows(result.rows,studentId,{CourseId:{[Op.in]:courseIds},sessionKind:'regular'},transaction)
    return result
  })
}

async function hydrateAttendanceRows(rows,studentId,where,transaction) {
  if(!rows.length)return
  const details=await Calendar.findAll({
    attributes:['id','content'],
    where:{...where,id:{[Op.in]:rows.map(row=>row.calendarId)}},
    include:[{model:Attend,attributes:['id','reason'],where:{StudentId:studentId},required:false}],
    transaction
  })
  const byId=new Map(details.map(row=>{const plain=row.get({plain:true});return [plain.id,plain]}))
  for(const row of rows){
    const detail=byId.get(row.calendarId)
    if(!detail)throw new Error('Attendance page changed during snapshot read')
    row.content=detail.content
    row.reason=['review','cancelled'].includes(row.status)?'':detail.Attends?.[0]?.reason??''
  }
}

module.exports = {
  getStudentReference,
  getStudentAttendanceHistory,
  getAdminWorkspaceAttendance,
  getAdminWorkspaceAttendancePage,
  getStudentDetails,
  getStudentsPage,
  getAdminStudentsPage,
  getAdminStudentDetails,
  updateStudent,
  reactivateStudent,
  updateTeachingNote,
  createStudent,
  deleteStudent,
  getStudentDeletionPreview
}
