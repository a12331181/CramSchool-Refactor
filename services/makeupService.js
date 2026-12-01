// 在交易內登記補課決定與目的課堂，連結原請假及折抵紀錄。

const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { overlapWhere } = require('../utils/scheduleInterval')
const { Op } = require('sequelize')

const {
  sequelize,
  Attend,
  Calendar,
  Course,
  Teacher,
  Student,
  MakeupLesson,
  TuitionBillItem,
  TuitionLeaveReview, User, AuditLog, Enrollment
} = require('../models')

const { isEffectiveAdmin, readReason } = require('../utils/accountLifecycle')
const { validSession } = require('../policies/sessionAccess')
const { compensationState, readCompensation } = require('./absenceCompensationRules')
const { resolveSessionRoster, loadSessionMakeups } = require('./sessionRosterRules')
const { getCandidateEnrollmentWhere } = require('./courseSessionEnrollmentRules')
const { isMakeupSource } = require('./makeupEligibility')
const { STATES } = require('../constants/makeup')

const { formatTaipeiDateTime, parseTaipeiDateTime } = require('../utils/date')

const sessionIncludes = () => [
  { model: Course, attributes: ['id', 'name'] },
  { model: Teacher, attributes: ['name'] }
]
function sessionLabel(session) {
  return [
    session.Course?.name,
    formatTaipeiDateTime(session.startAt) || '時間待補',
    session.Teacher?.name,
    session.status === 'cancelled' ? '已取消' : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

async function list({ offset, limit, attendId, date, studentId, courseId, originalDate, status, resolution }) {
  const scope = { ...(attendId && { id: attendId }), ...(studentId && { StudentId: studentId }), ...(status && { status }) }
  const originalScope = { ...(courseId && { CourseId: courseId }), ...(originalDate && { startAt: { [Op.gte]: parseTaipeiDateTime(originalDate + 'T00:00'), [Op.lt]: new Date(parseTaipeiDateTime(originalDate + 'T00:00').getTime() + 86400000) } }) }
  if (resolution === 'unreviewed') scope['$MakeupLesson.id$'] = null
  else if (resolution) scope['$MakeupLesson.state$'] = resolution
  const { count, rows } = await Attend.findAndCountAll({
    where: { ...scope, [Op.or]: [{ status: { [Op.in]: ['excused','absent'] } }, { '$MakeupLesson.id$': { [Op.ne]: null } }] },
    include: [
      Student,
      { model: Calendar, where: originalScope, required: true, include: sessionIncludes() },
      { model: MakeupLesson, include: [{ model: Calendar, as: 'target', include: sessionIncludes() }] }
    ],
    subQuery: false,
    order: [['id', 'DESC']],
    limit,
    offset
  })
  const ids = rows.map(row => row.id)
  const [items, reviews, targets] = await Promise.all([
    ids.length ? TuitionBillItem.findAll({ where: { ActiveLeaveAttendId: ids }, raw: true }) : [],
    ids.length
      ? TuitionLeaveReview.findAll({ where: { AttendId: ids }, order: [['id', 'DESC']], raw: true })
      : [],
    Calendar.findAll({
      where: {
        status: 'scheduled',
        startAt: {
          [Op.gte]: parseTaipeiDateTime(date + 'T00:00'),
          [Op.lt]: new Date(parseTaipeiDateTime(date + 'T00:00').getTime() + 86400000)
        }
      },
      include: sessionIncludes(),
      order: [
        ['startAt', 'ASC'],
        ['id', 'ASC']
      ]
    })
  ])
  return {
    count,
    targets: targets.map(s => ({ id: s.id, name: sessionLabel(s) })),
    rows: rows.map(raw => {
      const a = raw.toJSON(),
        m = a.MakeupLesson,
        bill = items.find(item => item.ActiveLeaveAttendId === a.id)
      const latest = reviews.find(item => item.AttendId === a.id)
      const review = latest?.attendVersion === a.version ? latest : null
      const compensation = compensationState(a, { makeup: m, review, credit: bill })
      return {
        id: a.id,
        name: a.Student.name,
        original: sessionLabel(a.Calendar),
        originalUrl:
          '/cramschool/attend/courses/' +
          a.Calendar.CourseId +
          '/calendar/' +
          a.CalendarId +
          '/students#roster-' +
          a.StudentId,
        state: m?.state || '',
        label: m?.state === 'closed' && !compensation.creditReserved ? '不補課（折抵另行核對）' : STATES[m?.state] || (compensation.creditReserved ? '已有折抵' : '待管理員決定'),
        attendVersion: a.version,
        unexcused: a.status === 'absent',
        originalStatus: a.status === 'absent' ? '曠課' : a.status === 'excused' ? '請假' : '已更正',
        version: m?.version ?? 0,
        targetId: m?.TargetCalendarId,
        target: m?.target && sessionLabel(m.target),
        corrected: !['excused','absent'].includes(a.status),
        compensationConflict: compensation.conflict,
        canChange: m?.state !== 'completed',
        creditReserved: compensation.creditReserved,
        billId: bill?.TuitionBillId,
        credit: bill
          ? '已列帳折抵'
          : review?.decision === 'approved'
            ? '已核准折抵'
            : review?.decision === 'rejected'
              ? '不予折抵'
              : '尚無折抵紀錄'
      }
    })
  }
}

async function update({ attendId, attendVersion, version, state, targetId, actorId, actorSessionVersion, reason, approveUnexcused = false }) {
  const note = readReason(reason)
  if (!['pending', 'scheduled', 'closed'].includes(state) || !Number.isSafeInteger(version) || version < 0 || version >= 2147483647 || !note) return false
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const lock = { transaction, lock: transaction.LOCK.UPDATE }
    const actor = await User.findByPk(actorId, lock)
    if (!isEffectiveAdmin(actor) || !Number.isSafeInteger(actorSessionVersion) || actor.sessionVersion !== actorSessionVersion) return false
    const a = await Attend.findByPk(attendId, lock)
    if (!a || !Number.isSafeInteger(attendVersion) || attendVersion < 0 || a.version !== attendVersion || (!['excused','absent'].includes(a.status) && state !== 'closed')) return false
    const unexcusedApproved = a.status === 'absent' && state !== 'closed'
    if (unexcusedApproved && approveUnexcused !== true) return false
    const original = await Calendar.findByPk(a.CalendarId, lock)
    const course = original && await Course.findByPk(original.CourseId, lock)
    if (!validSession(original) || !['scheduled', 'completed'].includes(original.status) || original.endAt > new Date() || Number(course?.isActive) !== 1) return false
    const current = await MakeupLesson.findOne({ where: { AttendId: attendId }, ...lock })
    if ((current?.version ?? 0) !== version || (!current && !['excused','absent'].includes(a.status)) || (current && !['pending', 'scheduled', 'closed'].includes(current.state))) return false
    const compensation = await readCompensation({ MakeupLesson, TuitionLeaveReview, TuitionBillItem }, a, transaction, { makeup: current })
    if (state !== 'closed' && compensation.creditReserved) return false
    if (state !== 'closed') {
      const sourceEnrollments = await Enrollment.findAll({ ...lock, raw: true, where: { StudentId: a.StudentId, CourseId: original.CourseId, ...getCandidateEnrollmentWhere(original.startAt, Op) } })
      const source = resolveSessionRoster({ enrollments: sourceEnrollments, attends: [a], startAt: original.startAt }).entries[0]
      if (!source?.canMarkFormal) return false
    }
    let target = null
    if (state === 'scheduled') {
      const id = targetId || current?.TargetCalendarId
      if (!id || id === a.CalendarId) return false
      const dest = await Calendar.findByPk(id, lock)
      const destCourse = dest && await Course.findByPk(dest.CourseId, lock)
      if (!validSession(dest) || dest.startAt < original.endAt || dest.startAt <= new Date() || dest.status !== 'scheduled' || Number(destCourse?.isActive) !== 1) return false
      const enrollments = await Enrollment.findAll({ ...lock, raw: true, where: { StudentId: a.StudentId, CourseId: dest.CourseId, ...getCandidateEnrollmentWhere(dest.startAt, Op) } })
      const targetAttends = await Attend.findAll({ ...lock, raw: true, where: { CalendarId: id, StudentId: a.StudentId } })
      const linked = await loadSessionMakeups({ MakeupLesson, Attend }, id, Op, transaction)
      const targetRoster = resolveSessionRoster({ enrollments, attends: targetAttends, makeups: linked.filter(m => m.AttendId !== a.id && m.Attend?.StudentId === a.StudentId), startAt: dest.startAt })
      if (targetRoster.entries.length || linked.some(m => !m.Attend?.StudentId)) return false
      target = id
    }
    const before = current ? { state: current.state, TargetCalendarId: current.TargetCalendarId, version: current.version, unexcusedApproved: current.unexcusedApproved } : null
    const data = { state, unexcusedApproved, TargetCalendarId: target, version: version + 1, updatedBy: actorId }
    const saved = current ? await current.update(data, { transaction }) : await MakeupLesson.create({ ...data, AttendId: attendId }, { transaction })
    await AuditLog.create({ actorId, entityType: 'MakeupLesson', entityId: current?.id ?? saved.id,
      action: 'decide', before, after: { ...data, AttendId: attendId }, reason: note }, { transaction })
    return true
  })
}
async function getStudentMakeupIds(studentId, startAt, endAt) {
  const rows = await MakeupLesson.findAll({
    attributes: ['TargetCalendarId', 'unexcusedApproved'],
    where: { state: { [Op.in]: ['scheduled', 'completed'] } },
    include: [
      { model: Attend, attributes: ['status'], required: true, where: { StudentId: studentId, status: { [Op.in]: ['excused','absent'] } } },
      {
        model: Calendar,
        as: 'target',
        required: true,
        attributes: [],
        where: overlapWhere(Op, { startAt, endAt })
      }
    ],
    raw: true, nest: true
  })
  return new Set(rows.filter(isMakeupSource).map(row => row.TargetCalendarId))
}

module.exports = { list, update, getStudentMakeupIds }
