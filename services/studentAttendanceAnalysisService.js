const { getTaipeiMonthRange, getTaipeiDate, isTaipeiDateKey, parseTaipeiDateTime } = require('../utils/date')
const { buildRows, summarize, attendanceAlerts, groupSummary, key, DEFAULT_ALERTS } = require('./studentAttendanceAnalysisRules')
const { loadSessionGrantRows } = require('./sessionEnrollmentGrantRules')
function periodRange(month, start, end) {
  const r = getTaipeiMonthRange(month)
  if (!r) return null
  if (start === undefined && end === undefined) return { start: r.monthStart, end: r.nextMonthStart, startAt: r.monthStartAt, endAt: r.nextMonthStartAt }
  if (!isTaipeiDateKey(start) || !isTaipeiDateKey(end) || start > end) return null
  const startAt = parseTaipeiDateTime(start + 'T00:00'), lastAt = parseTaipeiDateTime(end + 'T00:00')
  if (lastAt - startAt > 365 * 86400000) return null
  const endAt = new Date(lastAt.getTime() + 86400000)
  return { start, end: getTaipeiDate(endAt), startAt, endAt }
}
function createAnalysisService(models, Op, now = () => new Date()) {
  async function report(month, { studentId, courseId, courseIds, allowedPairs, start, end, settings = DEFAULT_ALERTS } = {}) {
    const period = periodRange(month, start, end)
    if (!period) throw new TypeError('Invalid period')
    return models.sequelize.transaction({ isolationLevel: 'REPEATABLE READ' }, async transaction => {
      const q = { raw: true, transaction }, instant = now(), today = getTaipeiDate(instant)
      const scopedCourses = courseIds ? courseIds.filter(id => !courseId || courseId === id) : courseId ? [courseId] : undefined
      // Include older ended sessions for a trailing streak across months; the report denominator is period-only.
      const sessions = await models.Calendar.findAll({ ...q, where: {
        ...(scopedCourses && { CourseId: scopedCourses }), sessionKind: 'regular',
        [Op.and]: [
          { [Op.or]: [{ status: { [Op.ne]: 'cancelled' } }, { status: null }] },
          { [Op.or]: [
            { startAt: { [Op.lt]: period.endAt }, endAt: { [Op.lte]: instant } },
            { [Op.or]: [{ startAt: null }, { endAt: null }], date: { [Op.lt]: period.end, [Op.lte]: today } }
          ] }
        ]
      } })
      const ids = sessions.map(s => s.id), courses = [...new Set(sessions.map(s => s.CourseId).filter(Boolean))]
      const [enrollments, grants, attendance, targetMakeups] = await Promise.all([
        models.Enrollment.findAll({ ...q, where: { CourseId: courses, ...(studentId && { StudentId: studentId }) } }),
        loadSessionGrantRows(models, Op, ids, { studentId, transaction }),
        models.Attend.findAll({ ...q, where: { CalendarId: ids, ...(studentId && { StudentId: studentId }) } }),
        models.MakeupLesson.findAll({ ...q, where: { TargetCalendarId: ids, state: ['scheduled','completed'] }, include: [{model: models.Attend, attributes: ['StudentId'], required: true}], nest: true })
      ])
      const attendIds = attendance.map(a => a.id)
      const [makeups, reviews, creditRows] = await Promise.all([
        models.MakeupLesson.findAll({ ...q, where: { AttendId: attendIds } }),
        models.TuitionLeaveReview.findAll({ ...q, where: { AttendId: attendIds } }),
        models.TuitionBillItem.findAll({ ...q, where: { ActiveLeaveAttendId: attendIds }, include: [{ model: models.TuitionBill, attributes: ['status'], required: true }], nest: true })
      ])
      const attempts = await models.MakeupAttempt.findAll({ ...q, where: { MakeupLessonId: makeups.map(m => m.id) } })
      const targets = await models.Calendar.findAll({ ...q, where: { id: [...new Set(attempts.map(a => a.CalendarId))] } })
      let history = buildRows({ sessions, enrollments, grants, attendance, makeups, attempts, targets, reviews, targetMakeups, credits: creditRows.map(c => ({ ...c, billStatus: c.TuitionBill?.status })) })
      if (allowedPairs) history = history.filter(row => allowedPairs.has(key(row.courseId, row.studentId)))
      const [students, courseRows] = await Promise.all([
        models.Student.findAll({ ...q, attributes: ['id', 'name'], where: { id: [...new Set(history.map(r => r.studentId))] } }),
        models.Course.findAll({ ...q, attributes: ['id', 'name', 'isActive'], where: { id: courses } })
      ])
      const names = new Map(students.map(s => [s.id, s.name])), courseNames = new Map(courseRows.map(c => [c.id, c.name]))
      history = history.map(r => ({ ...r, studentName: names.get(r.studentId) || `#${r.studentId}`, courseName: courseNames.get(r.courseId) || `#${r.courseId}` }))
      const rows = history.filter(r => r.day >= period.start && r.day < period.end)
      const alerts = attendanceAlerts(rows, { history, settings })
      const trend = groupSummary(rows.map(r => ({ ...r, monthKey: r.day.slice(0, 7) })), 'monthKey', 'monthKey').sort((a,b) => a.name.localeCompare(b.name))
      return { month, periodStart: period.start, periodEnd: getTaipeiDate(new Date(period.endAt.getTime() - 86400000)), rows, totals: summarize(rows), alerts, trend }
    })
  }
  return { report }
}
async function homeAlerts(viewer) {
  const models = require('../models'), Op = require('sequelize').Op
  const scope = await require('../policies/resourceScope').resourceScope(viewer)
  if (!scope.admin && !scope.teacherId) return []
  const courses = await models.Course.findAll({ attributes:['id'], where:{ isActive:true, ...(!scope.admin && {TeacherId:scope.teacherId}) }, raw:true })
  const courseIds = courses.map(c=>c.id)
  if (!courseIds.length) return []
  const { eligiblePairs } = require('../policies/resourceScope')
  const pairs = scope.admin ? eligiblePairs(await models.Enrollment.findAll({ where:{CourseId:courseIds}, raw:true }),new Date()).filter(p=>p.status==='active') : scope.pairs.filter(p=>courseIds.includes(p.CourseId))
  const students = await models.Student.findAll({ attributes:['id'], where:{id:[...new Set(pairs.map(p=>p.StudentId))],status:1},raw:true })
  const active = new Set(students.map(s=>s.id))
  const allowedPairs = new Set(pairs.filter(p=>active.has(p.StudentId)).map(p=>key(p.CourseId,p.StudentId)))
  if (!allowedPairs.size) return []
  const filters = { courseIds, allowedPairs }
  const { alerts } = await createAnalysisService(models, Op).report(getTaipeiDate().slice(0,7), filters)
  return alerts.map(a=>({studentName:a.studentName, courseName:a.courseName, high:a.high, consecutive:a.consecutive, maxStreak:a.maxStreak, absenceRate:a.absenceRate===null?'—':a.absenceRate.toFixed(1)+'%', lastDay:a.lastDay}))
}
module.exports = { periodRange, createAnalysisService, homeAlerts, analysisService: () => createAnalysisService(require('../models'), require('sequelize').Op) }
