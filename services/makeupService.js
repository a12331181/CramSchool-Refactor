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

async function list({ offset, limit, attendId, date }) {
  const scope = attendId ? { id: attendId } : {}
  const { count, rows } = await Attend.findAndCountAll({
    where: { ...scope, [Op.or]: [{ status: 'excused' }, { '$MakeupLesson.id$': { [Op.ne]: null } }] },
    include: [
      Student,
      { model: Calendar, include: sessionIncludes() },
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
        label: STATES[m?.state] || '待管理員決定',
        version: m?.version ?? 0,
        targetId: m?.TargetCalendarId,
        target: m?.target && sessionLabel(m.target),
        corrected: a.status !== 'excused',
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

async function update({ attendId, version, state, targetId, actorId, actorSessionVersion, reason }) {
  const note = readReason(reason)
  if (!['pending', 'scheduled', 'closed'].includes(state) || !Number.isSafeInteger(version) || version < 0 || version >= 2147483647 || !note) return false
  return sequelize.transaction(async transaction => {
    await lockScheduleWrites(sequelize, transaction)
    const lock = { transaction, lock: transaction.LOCK.UPDATE }
    const actor = await User.findByPk(actorId, lock)
    if (!isEffectiveAdmin(actor) || !Number.isSafeInteger(actorSessionVersion) || actor.sessionVersion !== actorSessionVersion) return false
    const a = await Attend.findByPk(attendId, lock)
    if (!a || (a.status !== 'excused' && state !== 'closed')) return false
    const original = await Calendar.findByPk(a.CalendarId, lock)
    const course = original && await Course.findByPk(original.CourseId, lock)
    if (!validSession(original) || !['scheduled', 'completed'].includes(original.status) || original.endAt > new Date() || Number(course?.isActive) !== 1) return false
    const current = await MakeupLesson.findOne({ where: { AttendId: attendId }, ...lock })
    if ((current?.version ?? 0) !== version || (!current && a.status !== 'excused') || (current && !['pending', 'scheduled', 'closed'].includes(current.state))) return false
    const compensation = await readCompensation({ MakeupLesson, TuitionLeaveReview, TuitionBillItem }, a, transaction, { makeup: current })
    if (state !== 'closed' && compensation.creditReserved) return false
    let target = null
    if (state === 'scheduled') {
      const id = targetId || current?.TargetCalendarId
      if (!id || id === a.CalendarId) return false
      const dest = await Calendar.findByPk(id, lock)
      const destCourse = dest && await Course.findByPk(dest.CourseId, lock)
      if (!validSession(dest) || dest.startAt < original.endAt || dest.startAt <= new Date() || dest.status !== 'scheduled' || Number(destCourse?.isActive) !== 1) return false
      const enrollments = await Enrollment.findAll({ ...lock, raw: true, where: { StudentId: a.StudentId, CourseId: dest.CourseId, ...getCandidateEnrollmentWhere(dest.startAt, Op) } })
      const originalEnrollments = await Enrollment.findAll({ ...lock, raw: true, where: { StudentId: a.StudentId, CourseId: original.CourseId, ...getCandidateEnrollmentWhere(original.startAt, Op) } })
      const source = resolveSessionRoster({ enrollments: originalEnrollments, attends: [a], startAt: original.startAt }).entries[0]
      if (!source?.canMarkFormal || !Number.isSafeInteger(a.version) || a.version < 0) return false
      const targetAttends = await Attend.findAll({ ...lock, raw: true, where: { CalendarId: id, StudentId: a.StudentId } })
      const linked = await loadSessionMakeups({ MakeupLesson, Attend }, id, Op, transaction)
      const targetRoster = resolveSessionRoster({ enrollments, attends: targetAttends, makeups: linked.filter(m => m.AttendId !== a.id && m.Attend?.StudentId === a.StudentId), startAt: dest.startAt })
      if (targetRoster.entries.length || linked.some(m => !m.Attend?.StudentId)) return false
      target = id
    }
    const before = current ? { state: current.state, TargetCalendarId: current.TargetCalendarId, version: current.version } : null
    const data = { state, TargetCalendarId: target, version: version + 1, updatedBy: actorId }
    const saved = current ? await current.update(data, { transaction }) : await MakeupLesson.create({ ...data, AttendId: attendId }, { transaction })
    await AuditLog.create({ actorId, entityType: 'MakeupLesson', entityId: current?.id ?? saved.id,
      action: 'decide', before, after: { ...data, AttendId: attendId }, reason: note }, { transaction })
    return true
  })
}
async function getStudentMakeupIds(studentId, startAt, endAt) {
  const rows = await MakeupLesson.findAll({
    attributes: ['TargetCalendarId'],
    where: { state: { [Op.in]: ['scheduled', 'completed'] } },
    include: [
      { model: Attend, attributes: [], required: true, where: { StudentId: studentId, status: 'excused' } },
      {
        model: Calendar,
        as: 'target',
        required: true,
        attributes: [],
        where: overlapWhere(Op, { startAt, endAt })
      }
    ],
    raw: true
  })
  return new Set(rows.map(row => row.TargetCalendarId))
}

module.exports = { list, update, getStudentMakeupIds }
