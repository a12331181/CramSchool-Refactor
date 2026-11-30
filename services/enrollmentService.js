// 維護學生選課的生效與結束日期，避免重複選課。

const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { Op } = require('sequelize')

const { Enrollment, Student, Course, sequelize } = require('../models')

const ENROLLMENT_STATUS = require('../constants/enrollmentStatus')
const STUDENT_STATUS = require('../constants/studentStatus')

const { getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')
const { assertEnrollmentUtc } = require('./courseSessionEnrollmentRules')

async function addEnrollment({ studentId, courseId }) {
  assertEnrollmentUtc(sequelize)
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    // 選課異動統一先鎖學生，再鎖課程，最後讀寫選課紀錄。
    const student = await Student.findByPk(studentId, {
      attributes: ['id', 'status'],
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
      attributes: ['id', 'isActive'],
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

    const currentEnrollment = await Enrollment.findOne({
      where: {
        StudentId: studentId,
        CourseId: courseId,
        status: ENROLLMENT_STATUS.ACTIVE
      },
      transaction
    })

    if (currentEnrollment) {
      return { allowed: true, created: false }
    }

    const startsAt = new Date()
    const startsOn = getTaipeiDate(startsAt)

    // 新期間從實際操作時間開始；舊日期制結束日仍沿用原有不含當日規則。
    const historyNeedsReview = await Enrollment.findOne({
      attributes: ['id'],
      where: {
        StudentId: studentId,
        CourseId: courseId,
        status: ENROLLMENT_STATUS.ENDED,
        [Op.or]: [
          { endsOn: null },
          { endsOn: { [Op.gt]: startsOn } },
          { endsAt: { [Op.gt]: startsAt } }
        ]
      },
      transaction
    })

    if (historyNeedsReview) {
      return {
        allowed: false,
        created: false,
        reason: 'ENROLLMENT_HISTORY_REQUIRES_REVIEW'
      }
    }

    await Enrollment.create({
      StudentId: studentId,
      CourseId: courseId,
      startsOn,
      startsAt,
      endsOn: null,
      endsAt: null,
      status: ENROLLMENT_STATUS.ACTIVE
    }, { transaction })

    return { allowed: true, created: true }
  })
}

async function removeEnrollment({ studentId, courseId, enrollmentId }) {
  assertEnrollmentUtc(sequelize)
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const student = await Student.findByPk(studentId, {
      attributes: ['id'],
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!student) {
      return { removed: false, reason: 'STUDENT_UNAVAILABLE' }
    }

    // 關閉的課程仍可退選，因此這裡不限制 isActive。
    const course = await Course.findByPk(courseId, {
      attributes: ['id'],
      transaction,
      lock: transaction.LOCK.UPDATE
    })

    if (!course) {
      return { removed: false, reason: 'COURSE_UNAVAILABLE' }
    }

    const enrollment = await Enrollment.findOne({
      where: {
        id: enrollmentId,
        StudentId: studentId,
        CourseId: courseId
      },
      transaction
    })

    if (!enrollment || enrollment.status !== ENROLLMENT_STATUS.ACTIVE) {
      return { removed: false, reason: 'ENROLLMENT_NOT_ACTIVE' }
    }

    const endsAt = new Date()
    const endsOn = getTaipeiDate(endsAt)

    if ((enrollment.startsOn && enrollment.startsOn > endsOn) || (enrollment.startsAt && enrollment.startsAt > endsAt)) {
      return { removed: false, reason: 'INVALID_END_DATE' }
    }

    await enrollment.update({
      endsOn,
      endsAt,
      status: ENROLLMENT_STATUS.ENDED
    }, { transaction })

    return { removed: true }
  })
}

async function getEnrollmentPage(studentId) {
  const student = await Student.findByPk(studentId, {
    attributes: ['id', 'studentNo', 'name', 'status'],
    include: [{
      model: Course,
      as: 'EnrolledCourses',
      attributes: ['id'],
      through: {
        attributes: ['id', 'startsOn', 'startsAt'],
        where: { status: ENROLLMENT_STATUS.ACTIVE }
      }
    }]
  })

  if (!student || Number(student.status) !== STUDENT_STATUS.ACTIVE) {
    return null
  }

  const memberships = new Map(student.EnrolledCourses.map(course => [course.id, course.Enrollment]))

  const courses = await Course.findAll({
    where: {
      [Op.or]: [
        { isActive: true },
        { id: { [Op.in]: [...memberships.keys()] } }
      ]
    },
    attributes: ['id', 'courseNo', 'name', 'isActive'],
    order: [['id', 'ASC']],
    raw: true
  })

  return {
    student: { id: student.id, name: student.name, studentNo: student.studentNo },
    courses: courses.map(course => ({
      ...course,
      isEnrolled: memberships.has(course.id),
      enrollmentId: memberships.get(course.id)?.id ?? null,
      effectiveStart: formatTaipeiDateTime(memberships.get(course.id)?.startsAt) || (memberships.get(course.id)?.startsOn ? `${memberships.get(course.id).startsOn}（舊日期制）` : '時間待核對')
    }))
  }
}

module.exports = {
  addEnrollment,
  removeEnrollment,
  getEnrollmentPage
}
