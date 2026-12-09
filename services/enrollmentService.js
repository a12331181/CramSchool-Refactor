// 維護學生選課的生效與結束日期，避免重複選課。

const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { Op } = require('sequelize')

const { Enrollment, Student, Course, Teacher, User, AuditLog, sequelize } = require('../models')

const ENROLLMENT_STATUS = require('../constants/enrollmentStatus')
const STUDENT_STATUS = require('../constants/studentStatus')

const { getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')
const { inspectEnrollmentConflicts } = require('./studentEnrollmentConflictService')
const { currentMembership, currentMemberships, historicalMembershipStates } = require('./currentEnrollmentRules')
const { assertEnrollmentUtc } = require('./courseSessionEnrollmentRules')
const { lockStudentActor } = require('./studentWriteAccess')
const { isEffectiveAdmin, readReason } = require('../utils/accountLifecycle')
const { readWithdrawalImpact } = require('./enrollmentWithdrawalService')
const { withdrawalToken, acceptedToken } = require('./enrollmentWithdrawalRules')

async function prepareAddEnrollment({studentId,courseId}, actor, transaction, startsAt, historyOnly=false) {
  // 選課異動統一先鎖學生，再鎖課程，最後讀寫選課紀錄。
  const student = await Student.findByPk(studentId, {
    attributes: ['id', 'status', 'version', 'name', 'studentNo'],
    raw: true,
    transaction,
    lock: transaction.LOCK.UPDATE
  })

  if (!student || Number(student.status) !== STUDENT_STATUS.ACTIVE) {
    return {
      allowed: false,
      created: false,
      reason: 'STUDENT_UNAVAILABLE'
    }
  }

  const course = await Course.findByPk(courseId, {
    attributes: ['id', 'isActive', 'name', 'courseNo', 'type', 'price', 'TeacherId', 'time'],
    raw: true,
    transaction,
    lock: transaction.LOCK.UPDATE
  })

  if (!course || !course.isActive) {
    return {
      allowed: false,
      created: false,
      reason: 'COURSE_UNAVAILABLE'
    }
  }

  startsAt=startsAt??new Date()
  const startsOn = getTaipeiDate(startsAt)
  const rows = await Enrollment.findAll({ where: { StudentId: studentId, CourseId: courseId }, raw: true, transaction, order: [['id', 'ASC']] })
  const membership = currentMembership(rows, startsAt)
  if (membership.state === 'active') return { allowed: false, created: false, reason: 'ALREADY_ENROLLED' }
  if (membership.state === 'review' || rows.some(row => row.endsAt > startsAt || row.endsOn > startsOn)) {
    return { allowed: false, created: false, reason: 'ENROLLMENT_HISTORY_REQUIRES_REVIEW' }
  }

  if (historyOnly && (!rows.some(row=>row.status===ENROLLMENT_STATUS.ENDED) || [...historicalMembershipStates(rows,startsAt).values()].some(state=>state!=='ended'))) {
    return {allowed:false,created:false,reason:'HISTORY_REQUIRED'}
  }
  const impact = await inspectEnrollmentConflicts(studentId, courseId, startsAt, transaction)
  const { evidence, ...summary } = impact
  const token = withdrawalToken(actor.id, ['enrollment-add', student.id, student.version, student.status,
    course.id, course.name, course.courseNo, course.type, course.price, course.isActive, course.TeacherId, course.time, rows, evidence])
  const teacher = Number.isSafeInteger(course.TeacherId) ? await Teacher.findByPk(course.TeacherId,{attributes:['name'],raw:true,transaction}) : null
  const preview = {student, course:{...course,teacherName:teacher?.name||'待核對'}, ...summary, token, allowed: !impact.review.length && !impact.conflicts.length}
  return {ok:true,preview,startsAt,startsOn}
}

async function persistAddEnrollment({studentId,courseId,startsAt,startsOn},actor,transaction) {
  const enrollment = await Enrollment.create({
    StudentId: studentId,
    CourseId: courseId,
    startsOn,
    startsAt,
    endsOn: null,
    endsAt: null,
    status: ENROLLMENT_STATUS.ACTIVE
  }, { transaction })

  await AuditLog.create({actorId:actor.id,entityType:'Student',entityId:studentId,action:'enrollment_add',after:{enrollmentId:enrollment.id,courseId,startsOn,startsAt,status:ENROLLMENT_STATUS.ACTIVE}},{transaction})
  return {allowed:true,created:true}
}

async function runAddEnrollment({studentId,courseId,confirmation},identity,write) {
  assertEnrollmentUtc(sequelize)
  return sequelize.transaction({isolationLevel:'READ COMMITTED'},async transaction=>{
    await lockScheduleWrites(sequelize,transaction)
    const actor=await lockStudentActor(User,transaction,identity)
    if(!isEffectiveAdmin(actor))return {allowed:false,created:false,reason:'FORBIDDEN'}
    const plan=await prepareAddEnrollment({studentId,courseId},actor,transaction)
    if(!plan.ok)return plan.reason==='ALREADY_ENROLLED' ? {...plan,allowed:write}:plan
    const {preview,startsAt,startsOn}=plan
    if(!write)return {ok:true,preview}
    const {student,course,token,allowed,...summary}=preview
    if(preview.review.length)return {allowed:false,created:false,reason:'SCHEDULE_REQUIRES_REVIEW',...summary}
    if(preview.conflicts.length)return {allowed:false,created:false,reason:'STUDENT_SCHEDULE_CONFLICT',...summary}
    if(!acceptedToken(confirmation,token))return {allowed:false,created:false,reason:'STALE_PREVIEW',preview}
    return persistAddEnrollment({studentId,courseId,startsAt,startsOn},actor,transaction)
  })
}

// All candidates are checked under the same schedule lock before any write.
// A stale or blocked member rejects the entire batch. No historical row is updated.
const REENROLL_BATCH_LIMIT=20
async function runBatchReenrollment({courseId,studentIds,confirmation},identity,write=false) {
  if(!Number.isSafeInteger(courseId)||courseId<1||!Array.isArray(studentIds)||!studentIds.length||studentIds.length>REENROLL_BATCH_LIMIT||studentIds.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(studentIds).size!==studentIds.length)return {ok:false,code:'INVALID_SELECTION'}
  const ids=studentIds.slice().sort((a,b)=>a-b)
  assertEnrollmentUtc(sequelize)
  return sequelize.transaction({isolationLevel:'READ COMMITTED'},async transaction=>{
    await lockScheduleWrites(sequelize,transaction)
    const actor=await lockStudentActor(User,transaction,identity)
    if(!isEffectiveAdmin(actor))return {ok:false,code:'FORBIDDEN'}
    // Lock candidates in stable order before the course and the common effective instant.
    for(const id of ids)await Student.findByPk(id,{attributes:['id'],transaction,lock:transaction.LOCK.UPDATE})
    await Course.findByPk(courseId,{attributes:['id'],transaction,lock:transaction.LOCK.UPDATE})
    const now=new Date(), plans=[]
    for(const studentId of ids)plans.push(await prepareAddEnrollment({studentId,courseId},actor,transaction,now,true))
    const rows=plans.map((plan,i)=>({studentId:ids[i],student:plan.preview?.student,allowed:plan.preview?.allowed===true,reason:plan.reason,review:plan.preview?.review??[],conflicts:plan.preview?.conflicts??[]}))
    const allowed=rows.every(row=>row.allowed)
    const course=plans.find(plan=>plan.ok)?.preview.course
    const schedule=plans.find(plan=>plan.ok)?.preview
    const token=allowed?withdrawalToken(actor.id,['batch-reenroll',courseId,ids,plans.map(p=>p.preview.token)]):null
    const preview={courseId,course,rows,allowed,token,scheduledCount:schedule?.scheduledCount,upcomingSessions:schedule?.upcomingSessions??[],moreSessions:schedule?.moreSessions}
    if(!write)return {ok:true,preview}
    if(!allowed)return {ok:false,code:'BATCH_BLOCKED',preview}
    if(!acceptedToken(confirmation,token))return {ok:false,code:'STALE_PREVIEW',preview}
    for(let i=0;i<ids.length;i++)await persistAddEnrollment({studentId:ids[i],courseId,startsAt:plans[i].startsAt,startsOn:plans[i].startsOn},actor,transaction)
    return {ok:true,created:ids.length}
  })
}

const addEnrollment = (input, identity) => runAddEnrollment(input, identity, true)
const getAddEnrollmentPreview = (studentId, courseId, identity) => runAddEnrollment({studentId,courseId}, identity, false)

// Same transaction/lock order for read-only preview and final write. READ COMMITTED
// avoids reusing a pre-lock snapshot of concurrently recorded payments.
async function withdrawal({studentId,courseId,enrollmentId,confirmation,reason,confirmed},identity,write) {
  assertEnrollmentUtc(sequelize)
  const note=write?readReason(reason):null
  if(write&&(!note||confirmed!=='1'))return {removed:false,reason:'CONFIRMATION_REQUIRED'}
  return sequelize.transaction({isolationLevel:'READ COMMITTED'},async transaction=>{
    await lockScheduleWrites(sequelize,transaction)
    const actor=await lockStudentActor(User,transaction,identity)
    if(!isEffectiveAdmin(actor))return {removed:false,reason:'FORBIDDEN'}
    const locked={transaction,lock:transaction.LOCK.UPDATE,raw:true}
    const student=await Student.findByPk(studentId,{...locked,attributes:['id','studentNo','name','status','version']})
    if(!student)return {removed:false,reason:'STUDENT_UNAVAILABLE'}
    const course=await Course.findByPk(courseId,{...locked,attributes:['id','name','courseNo','type','price','isActive']})
    if(!course)return {removed:false,reason:'COURSE_UNAVAILABLE'}
    const periods=await Enrollment.findAll({...locked,where:{StudentId:studentId,CourseId:courseId},order:[['id','ASC']]})
    const now=new Date()
    const current=currentMembership(periods,now)
    if(current.state!=='active'||current.enrollment.id!==enrollmentId)return {removed:false,reason:current.state==='review'?'ENROLLMENT_HISTORY_REQUIRES_REVIEW':'ENROLLMENT_NOT_ACTIVE'}
    const enrollment=current.enrollment
    const impact=await readWithdrawalImpact({student,course,enrollment,periods,now,transaction})
    const {evidence,...summary}=impact
    const token=withdrawalToken(actor.id,evidence)
    const preview={student,course,enrollmentId,token,...summary,effectiveStart:formatTaipeiDateTime(enrollment.startsAt)||enrollment.startsOn,previewTime:formatTaipeiDateTime(now)}
    if(!write)return {ok:true,preview}
    if(!acceptedToken(confirmation,token))return {removed:false,reason:'STALE_PREVIEW',preview}
    const changes={endsOn:getTaipeiDate(now),endsAt:now,status:ENROLLMENT_STATUS.ENDED}
    const [updated]=await Enrollment.update(changes,{where:{id:enrollmentId,StudentId:studentId,CourseId:courseId,status:ENROLLMENT_STATUS.ACTIVE},transaction})
    if(updated!==1)throw new Error('Enrollment changed inside withdrawal transaction')
    await AuditLog.create({actorId:actor.id,entityType:'Student',entityId:studentId,action:'enrollment_end',before:{enrollmentId,courseId,status:enrollment.status,startsAt:enrollment.startsAt,startsOn:enrollment.startsOn},after:{enrollmentId,courseId,...changes},reason:note},{transaction})
    return {removed:true,lastCourse:impact.lastCourse}
  })
}
const getWithdrawalPreview=(input,identity)=>withdrawal(input,identity,false)
const removeEnrollment=(input,identity)=>withdrawal(input,identity,true)

async function getEnrollmentPage(studentId) {
  const student = await Student.findByPk(studentId, {
    attributes: ['id', 'studentNo', 'name', 'status']
  })

  if (!student || Number(student.status) !== STUDENT_STATUS.ACTIVE) {
    return null
  }

  const rows = await Enrollment.findAll({ where: { StudentId: studentId }, raw: true, order: [['id', 'ASC']] })
  const now = new Date()
  const memberships = new Map(currentMemberships(rows, now).map(row => [row.CourseId, row]))
  const reviewIds = new Set(rows.map(row => row.CourseId).filter(id => currentMembership(rows.filter(row => row.CourseId === id), now).state === 'review'))

  const courses = await Course.findAll({
    where: {
      [Op.or]: [
        { isActive: true },
        { id: { [Op.in]: [...new Set(rows.map(row => row.CourseId))] } }
      ]
    },
    attributes: ['id', 'courseNo', 'name', 'isActive', 'type', 'price', 'TeacherId', 'time'],
    include: [{model:Teacher,attributes:['name'],required:false}],
    nest: true,
    order: [['id', 'ASC']],
    raw: true
  })

  return {
    student: { id: student.id, name: student.name, studentNo: student.studentNo },
    history: rows.filter(row => row.status === ENROLLMENT_STATUS.ENDED).map(row => ({ ...row, courseName: courses.find(c => c.id === row.CourseId)?.name || `課程 #${row.CourseId}`, effectiveStart: formatTaipeiDateTime(row.startsAt) || row.startsOn || "待核對", effectiveEnd: formatTaipeiDateTime(row.endsAt) || row.endsOn || "待核對" })),
    courses: courses.filter(course => course.isActive || memberships.has(course.id) || reviewIds.has(course.id)).map(course => ({
      ...course,
      teacherName:course.Teacher?.name||'待核對',
      requiresReview: reviewIds.has(course.id),
      isEnrolled: memberships.has(course.id),
      enrollmentId: memberships.get(course.id)?.id ?? null,
      effectiveStart: formatTaipeiDateTime(memberships.get(course.id)?.startsAt) || (memberships.get(course.id)?.startsOn ? `${memberships.get(course.id).startsOn}（舊日期制）` : '時間待核對')
    }))
  }
}

module.exports = {
  getAddEnrollmentPreview,
  runBatchReenrollment,
  REENROLL_BATCH_LIMIT,
  getWithdrawalPreview,
  addEnrollment,
  removeEnrollment,
  getEnrollmentPage
}
