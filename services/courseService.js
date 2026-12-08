const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
// 查詢與維護課程、計價設定及啟用狀態。

const { Op } = require('sequelize')

const {Course, CoursePrefix, Teacher, Student, Calendar, Enrollment, SessionEnrollmentGrant, LegacyTuition, TuitionBill, TuitionBillItem, TuitionLeaveReview, MakeupLesson, MakeupAttempt, User, AuditLog, Diary, Attend, CourseInventory, sequelize} = require('../models')

const { isEffectiveAdmin, readReason } = require('../utils/accountLifecycle')
const { checkClosure, planCourseEnrollmentClosure } = require('./courseClosureRules')
const { ENROLLMENT_PERIOD_FIELDS, assertEnrollmentUtc } = require('./courseSessionEnrollmentRules')
const { withdrawalToken, acceptedToken } = require('./enrollmentWithdrawalRules')
const { getTaipeiDate } = require('../utils/date')
const { COURSE_TIMES, COURSE_TYPES, MAX_COURSE_PRICE } = require('../constants/courseOptions')
const STUDENT_STATUS = require('../constants/studentStatus')
const TEACHER_STATUS = require('../constants/teacherStatus')

const { allocateCourseNo, ReferenceNumberExhaustedError } = require('./referenceNumberService')
const { getTeacherAccountInclude } = require('./teacherService')

async function getCourseDirectoryPage({ limit, offset, scope }) {
  if (!scope || (!scope.admin && (!Number.isSafeInteger(scope.teacherId) || scope.teacherId < 1))) return { courses: [], count: 0 }
  // Scope before COUNT/LIMIT/OFFSET; action visibility alone is not a directory ACL.
  const where = { isActive: true }
  const assigned = !scope.admin ? await Calendar.findAll({
    attributes: ['CourseId'], where: { TeacherId: scope.teacherId,
      status: { [Op.in]: ['scheduled', 'completed', 'cancelled'] }, startAt: { [Op.ne]: null }, endAt: { [Op.ne]: null } },
    group: ['CourseId'], raw: true
  }) : []
  const assignedIds = new Set(assigned.map(row => row.CourseId).filter(Number.isSafeInteger))
  const diaryIds = !scope.admin ? await require('./diaryService').getReadableDiaryCourseIds(scope) : new Set()
  if (!scope.admin) {
    const ids = [...new Set([...scope.ownedCourseIds, ...scope.substituteCourseIds, ...assignedIds, ...diaryIds])]
    if (!ids.length) return { courses: [], count: 0 }
    where.id = { [Op.in]: ids }
  }
  const { rows, count } = await Course.findAndCountAll({
    attributes: ['id', 'courseNo', 'name', 'time'],
    where,
    include: [{ model: Teacher, attributes: ['id', 'name'], include: [getTeacherAccountInclude()] }],
    order: [['id', 'ASC']],
    limit,
    offset,
    raw: true,
    nest: true
  })
  const canReadCourse = course => Boolean(scope.admin || scope.ownedCourseIds.includes(course.id) || assignedIds.has(course.id))
  return {
    courses: rows.map(course => ({
      ...course,
      canViewCalendar: canReadCourse(course),
      canViewDiaries: scope.admin || diaryIds.has(course.id),
      canViewRoster: Boolean(scope && require('../policies/resourceScope').canReadCourseRoster(scope, course.id))
    })),
    count
  }
}

async function getCourseEnrolledStudents(courseId, scope) {
  const policy = require('../policies/resourceScope')
  if (!scope || !policy.canReadCourseRoster(scope, courseId)) return null
  if (!scope.admin) {
    const course = await Course.findOne({ attributes: ['id', 'courseNo', 'name'], where: { id: courseId, isActive: true }, raw: true })
    if (!course) return null
    const students = await Student.findAll({ attributes: ['id', 'studentNo', 'name', 'school', 'grade'], where: { id: policy.studentIds(scope, courseId), status: STUDENT_STATUS.ACTIVE }, raw: true, order: [['id', 'ASC']] })
    return { course, students: students.map(row => require('../policies/studentAccess').projectStudent(row, require('../policies/studentAccess').studentAccess(scope,row.id,courseId))) }
  }
  const course = await Course.findOne({
    attributes: ['id', 'courseNo', 'name'],
    where: { id: courseId, isActive: true },
    include: [{
      model: Student,
      as: 'EnrolledStudents',
      attributes: ['id', 'studentNo', 'name', 'school', 'grade'],
      where: { status: STUDENT_STATUS.ACTIVE },
      through: { attributes: [] },
      required: false
    }]
  })

  if (!course) return null
  const { EnrolledStudents: students, ...courseData } = course.toJSON()
  return { course: courseData, students }
}

async function getAdminCoursesPage({ page, pageSize }) {
  const result = await Course.findAndCountAll({
    attributes: [
      'id',
      'courseNo',
      'name',
      'time',
      'type',
      'price',
      'TeacherId',
      'isActive'
    ],
    include: [{
      model: Teacher,
      attributes: ['id', 'name'],
      include: [getTeacherAccountInclude()],
      required: false
    }],
    order: [
      ['isActive', 'DESC'],
      ['id', 'ASC']
    ],
    limit: pageSize,
    offset: (page - 1) * pageSize
  })

  return {
    rows: result.rows.map(course => course.toJSON()),
    count: result.count
  }
}

function findActiveTeacherForAssignment(id, transaction) {
  return Teacher.findOne({
    where: { id, status: TEACHER_STATUS.ACTIVE },
    attributes: ['id'],
    transaction,
    lock: transaction.LOCK.SHARE
  })
}

async function getCourseFormData(currentTeacherId) {
  const active = { status: TEACHER_STATUS.ACTIVE }
  const teachers = await Teacher.findAll({
    attributes: ['id', 'name', 'status'],
    where: currentTeacherId == null ? active : { [Op.or]: [active, { id: currentTeacherId }] },
    include: [getTeacherAccountInclude()],
    order: [['id', 'ASC']],
    raw: true,
    nest: true
  })

  return {
    teachers: teachers.map(teacher => ({ ...teacher, isActiveTeacher: teacher.status === TEACHER_STATUS.ACTIVE }))
  }
}

function getCourseSettingsError({ time, type, price, teacherId }) {
  if (!Object.values(COURSE_TIMES).includes(time)) return 'INVALID_TIME'
  if (!Object.values(COURSE_TYPES).includes(type)) return 'INVALID_TYPE'
  if (!Number.isSafeInteger(price) || price < 0 || price > MAX_COURSE_PRICE) return 'INVALID_PRICE'
  if (!Number.isSafeInteger(teacherId) || teacherId < 1) return 'INVALID_TEACHER_ID'
  return null
}

async function createCourse(courseData = {}) {
  const {
    name,
    time,
    type,
    price,
    teacherId,
    coursePrefix
  } = courseData

  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.trim().length > 255
  ) {
    return { created: false, reason: 'INVALID_NAME' }
  }

  if (typeof coursePrefix !== 'string' || coursePrefix.length !== 2 || !/^[A-Z]{2}$/.test(coursePrefix)) {
    return { created: false, reason: 'INVALID_COURSE_PREFIX' }
  }

  const reason = getCourseSettingsError(courseData)
  if (reason) return { created: false, reason }

  return sequelize.transaction(async transaction => {
    const prefix = await CoursePrefix.findOne({ where: { code: coursePrefix, isActive: true }, transaction, lock: transaction.LOCK.UPDATE })
    if (!prefix) return { created: false, reason: 'COURSE_PREFIX_UNAVAILABLE' }
    const teacher = await findActiveTeacherForAssignment(teacherId, transaction)
    if (!teacher) return { created: false, reason: 'TEACHER_UNAVAILABLE' }

    const courseNo = await allocateCourseNo(coursePrefix, transaction)
    const course = await Course.create({
      courseNo,
      name: name.trim(),
      time,
      type,
      price,
      TeacherId: teacherId,
      isActive: true
    }, { transaction })

    return { created: true, courseId: course.id, courseNo }
  }).catch(error => {
    if (error instanceof ReferenceNumberExhaustedError) return { created: false, reason: 'COURSE_NUMBER_EXHAUSTED' }
    throw error
  })
}

async function getCourseEditData(courseId) {
  const course = await Course.findByPk(courseId, {
    attributes: [
      'id',
      'courseNo',
      'name',
      'time',
      'type',
      'price',
      'TeacherId',
      'isActive'
    ]
  })

  if (!course || course.isActive === false) {
    return null
  }

  const formData = await getCourseFormData(course.TeacherId)

  return {
    course: course.toJSON(),
    teachers: formData.teachers
  }
}

async function updateCourse(courseId, courseData = {}) {
  if (!Number.isSafeInteger(courseId) || courseId < 1) return { ok: false, code: 'INVALID_COURSE_ID' }

  return sequelize.transaction(async transaction => {
    const course = await Course.findByPk(courseId, {
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!course) {
      return {
        ok: false,
        code: 'COURSE_NOT_FOUND'
      }
    }

    if (course.isActive === false) {
      return {
        ok: false,
        code: 'COURSE_CLOSED'
      }
    }

    const price = courseData.type === course.type ? courseData.price : courseData.changedTypePrice
    const code = getCourseSettingsError({ ...courseData, price })
    if (code) return { ok: false, code }

    if (courseData.teacherId !== course.TeacherId) {
      const teacher = await findActiveTeacherForAssignment(courseData.teacherId, transaction)
      if (!teacher) return { ok: false, code: 'TEACHER_UNAVAILABLE' }
    }

    await course.update({
      time: courseData.time,
      type: courseData.type,
      price,
      TeacherId: courseData.teacherId
    }, { transaction })

    return {
      ok: true,
      data: {
        id: course.id
      }
    }
  })
}

async function deleteCourse(courseId) {
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const course = await Course.findByPk(courseId, {
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!course) {
      return { ok: false, code: 'COURSE_NOT_FOUND' }
    }

    if(await CourseInventory.findOne({where:{CourseId:courseId},transaction,lock:transaction.LOCK.UPDATE}))return {ok:false,code:'COURSE_HAS_INVENTORY'}

    const billItem = await TuitionBillItem.findOne({
      attributes: ['id'],
      where: { CourseId: courseId },
      transaction
    })

    if (billItem) {
      return { ok: false, code: 'COURSE_HAS_TUITION_BILL_ITEMS' }
    }

    const calendarWithSessionData = await Calendar.findOne({
      attributes: ['id'],
      where: {
        CourseId: courseId,
        [Op.or]: [
          { status: { [Op.ne]: null } },
          { startAt: { [Op.ne]: null } },
          { endAt: { [Op.ne]: null } },
          { TeacherId: { [Op.ne]: null } }
        ]
      },
      transaction
    })

    if (calendarWithSessionData) {
      return {
        ok: false,
        code: 'COURSE_HAS_SESSION_RECORDS'
      }
    }
    
    const enrollment = await Enrollment.findOne({
      attributes: ['id'],
      where: { CourseId: courseId },
      transaction
    })

    if (enrollment) {
      return { ok: false, code: 'COURSE_HAS_ENROLLMENTS' }
    }

    const legacyCharge = await LegacyTuition.findOne({
      attributes: ['id'],
      where: { CourseId: courseId },
      transaction
    })

    if (legacyCharge) {
      return { ok: false, code: 'COURSE_HAS_TUITIONS' }
    }

    const diary = await Diary.findOne({
      attributes: ['id'],
      where: { CourseId: courseId },
      transaction
    })

    if (diary) {
      return { ok: false, code: 'COURSE_HAS_DIARIES' }
    }

    const closedCalendar = await Calendar.findOne({
      attributes: ['id'],
      where: {
        CourseId: courseId,
        isActive: false
      },
      transaction
    })

    if (closedCalendar) {
      return {
        ok: false,
        code: 'COURSE_HAS_CLOSED_CALENDARS'
      }
    }

    const attend = await Attend.findOne({
      attributes: ['id'],
      include: [{
        model: Calendar,
        attributes: [],
        where: { CourseId: courseId },
        required: true
      }],
      transaction
    })

    if (attend) {
      return { ok: false, code: 'COURSE_HAS_ATTENDANCE' }
    }

    await Calendar.destroy({
      where: { CourseId: courseId },
      transaction
    })

    await course.destroy({ transaction })

    return { ok: true }
  })
}

async function setCourseActive(courseId, isActive, { actorId, actorSessionVersion, reason, draftKey } = {}) {
  if (typeof isActive !== 'boolean') {
    throw new TypeError('課程狀態必須是布林值')
  }

  const note=readReason(reason)
  if(!note)return {ok:false,code:'REASON_REQUIRED'}
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const actor=await User.findByPk(actorId,{transaction,lock:transaction.LOCK.UPDATE})
    if(!isEffectiveAdmin(actor)||!Number.isSafeInteger(actorSessionVersion)||actorSessionVersion<1||actor.sessionVersion!==actorSessionVersion)return {ok:false,code:'FORBIDDEN'}
    const course = await Course.findByPk(courseId, {
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!course) {
      return {
        ok: false,
        code: 'COURSE_NOT_FOUND'
      }
    }

    if (course.isActive === isActive) {
      return {
        ok: true,
        changed: false
      }
    }

    const now = new Date()
    let drafts=[], ended=[], closureEvidence=null
    if(!isActive){
      if(await CourseInventory.findOne({where:{CourseId:courseId,quantity:{[Op.ne]:0}},transaction,lock:transaction.LOCK.UPDATE}))return {ok:false,code:'INVENTORY_NONZERO'}
      const check=await checkClosure({Calendar,Attend,Enrollment,SessionEnrollmentGrant,MakeupLesson,MakeupAttempt,TuitionLeaveReview,TuitionBill,TuitionBillItem},Op,courseId,transaction,now)
      if(!check.ok)return check
      drafts=check.drafts
      closureEvidence=check.key
    }
    const periods=await Enrollment.findAll({where:{CourseId:courseId},attributes:['id','StudentId','CourseId',...ENROLLMENT_PERIOD_FIELDS],transaction,lock:transaction.LOCK.UPDATE,raw:true,order:[['id','ASC']]})
    const plan=planCourseEnrollmentClosure(periods,now)
    // A legacy closed course with remaining active or ambiguous intervals must
    // be reconciled explicitly; reopening must never revive those students.
    if(!plan || (isActive && plan.length)) return {ok:false,code:'ENROLLMENT_REQUIRES_REVIEW'}
    if(!isActive){
      const students=plan.length?await Student.findAll({where:{id:plan.map(p=>p.StudentId)},attributes:['id','studentNo','name','status'],transaction,lock:transaction.LOCK.UPDATE,raw:true,order:[['id','ASC']]}):[]
      const byId=new Map(students.map(s=>[s.id,s]))
      if(plan.some(p=>Number(byId.get(p.StudentId)?.status)!==STUDENT_STATUS.ACTIVE))return {ok:false,code:'ENROLLMENT_REQUIRES_REVIEW'}
      const enrollments=plan.map(p=>({id:p.id,studentId:p.StudentId,studentNo:byId.get(p.StudentId).studentNo,name:byId.get(p.StudentId).name}))
      const key=withdrawalToken(actorId,['course-close',courseId,note,course.name,course.courseNo,closureEvidence,periods,students])
      if((plan.length||drafts.length||draftKey!==undefined)&&!acceptedToken(draftKey,key))return {ok:false,code:'CLOSE_CONFIRMATION_REQUIRED',course:{id:courseId,name:course.name,courseNo:course.courseNo},drafts,enrollments,key}
      if(plan.length)assertEnrollmentUtc(sequelize)
      const changes={status:'ended',endsAt:now,endsOn:getTaipeiDate(now)}
      for(const p of plan){
        const [count]=await Enrollment.update(changes,{where:{id:p.id,StudentId:p.StudentId,CourseId:courseId,status:'active'},transaction})
        if(count!==1)throw new Error('Enrollment changed inside course closure transaction')
        await AuditLog.create({actorId,entityType:'Student',entityId:p.StudentId,action:'enrollment_end',before:{enrollmentId:p.id,courseId,status:p.status,startsOn:p.startsOn,startsAt:p.startsAt},after:{enrollmentId:p.id,courseId,...changes},reason:note},{transaction})
        ended.push(p.id)
      }
    }
    const before={isActive:course.isActive}
    await course.update(
      { isActive },
      { transaction }
    )

    await AuditLog.create({actorId,entityType:'Course',entityId:courseId,action:isActive?'reopen':'close',before,after:{isActive,drafts,endedEnrollmentIds:ended},reason:note},{transaction})
    return {
      ok: true,
      changed: true
    }
  })
}

// Read-only historical chooser. Actual enrollment always uses the existing
// locked preview/confirmation path; no historical period is ever reactivated.
async function getCourseReenrollmentCandidates(courseId, {actorId,actorSessionVersion} = {}) {
  const {currentMembership,historicalMembershipStates} = require('./currentEnrollmentRules')
  return sequelize.transaction(async transaction => {
    const actor=await User.findByPk(actorId,{transaction})
    if(!isEffectiveAdmin(actor)||!Number.isSafeInteger(actorSessionVersion)||actorSessionVersion<1||actor.sessionVersion!==actorSessionVersion)return {ok:false,code:'FORBIDDEN'}
    const course=await Course.findByPk(courseId,{attributes:['id','name','courseNo','isActive'],raw:true,transaction})
    if(!course)return {ok:false,code:'COURSE_NOT_FOUND'}
    if(course.isActive!==true)return {ok:false,code:'COURSE_CLOSED'}
    const periods=await Enrollment.findAll({where:{CourseId:courseId},attributes:['id','StudentId','CourseId',...ENROLLMENT_PERIOD_FIELDS],raw:true,transaction,order:[['id','ASC']]})
    const groups=new Map(),now=new Date(),states=historicalMembershipStates(periods,now)
    for(const period of periods){
      if(!Number.isSafeInteger(period.StudentId)||period.StudentId<1)continue
      if(!groups.has(period.StudentId))groups.set(period.StudentId,[])
      groups.get(period.StudentId).push(period)
    }
    const ids=[...groups].filter(([,group])=>group.some(p=>p.status==='ended')).map(([id])=>id)
    const students=ids.length?await Student.findAll({where:{id:ids},attributes:['id','name','studentNo','status'],raw:true,transaction}):[]
    const byId=new Map(students.map(s=>[s.id,s]))
    const rows=ids.map(id=>{
      const group=groups.get(id),student=byId.get(id),membership=currentMembership(group,now)
      const history=group.filter(p=>p.status==='ended')
      const review=membership.state==='review'||history.some(p=>states.get(p.id)!=='ended')||!student
      const label=review?'修課資料待核對':membership.state==='active'?'目前已修課':Number(student.status)===STUDENT_STATUS.ACTIVE?'可重新選課':Number(student.status)===STUDENT_STATUS.LEFT?'學生已離校':'學籍資料待核對'
      return {id,name:student?.name??'學生資料待核對',studentNo:student?.studentNo??'—',historyCount:history.length,label,allowed:label==='可重新選課'}
    }).sort((a,b)=>a.studentNo.localeCompare(b.studentNo)||a.id-b.id)
    return {ok:true,course,rows,candidateCount:rows.filter(r=>r.allowed).length}
  })
}

module.exports = {
  getCourseDirectoryPage,
  getCourseEnrolledStudents,
  getAdminCoursesPage,
  getCourseFormData,
  createCourse,
  getCourseEditData,
  updateCourse,
  deleteCourse,
  setCourseActive,
  getCourseReenrollmentCandidates
}
