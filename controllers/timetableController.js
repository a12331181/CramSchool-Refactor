const { returnUrl } = require('../utils/workspaceNavigation')
// 處理課表篩選、教室登記和單堂調課表單。

const responses = require('../constants/messages/timetable')

const calendars = require('../services/calendarService')
const schedule = require('../services/timetableService')
const { resourceScope, canReadStudent } = require('../policies/resourceScope')
const { canEditScheduledSession } = require('../policies/sessionAccess')
const { readPositiveId } = require('../utils/formNumbers')

const { getTaipeiDate, parseTaipeiDateTime, formatTaipeiDateTime } = require('../utils/date')
const { sendPageError } = require('../utils/pageError')
const { monthGrid, adjacentMonth, scheduleUrl } = require('../utils/monthCalendar')
const { layoutTimetable } = require('../utils/timetableLayout')

const { showWarnings } = require('./adminCalendarController')

async function timetable(req, res) {
  const month = req.query.month
  if (month !== undefined && (typeof month !== 'string' || !require('../utils/date').getTaipeiMonthRange(month))) return sendPageError(res,400,responses.timetableInvalidDate)
  const day = month ? month + '-01' : req.query.date ?? getTaipeiDate()
  const mode = req.query.mode ?? (/Mobile|Android|iPhone/i.test(req.get('User-Agent') || '') ? 'day' : 'month')
  if (typeof day !== 'string' || !parseTaipeiDateTime(day + 'T00:00') || !['day', 'week', 'rooms', 'month'].includes(mode))
    return sendPageError(res, 400, responses.timetableInvalidDate)
  const showCancelled = req.query.cancelled === '1'
  if (req.query.cancelled !== undefined && !['0','1'].includes(req.query.cancelled)) return sendPageError(res,400,responses.timetableInvalidFilter)
  const filters = {}
  for (const name of ['courseId', 'teacherId', 'classroomId', 'studentId']) {
    if (req.query[name] === undefined || req.query[name] === '') continue
    if (!Number.isSafeInteger(readPositiveId(req.query[name])))
      return sendPageError(res, 400, responses.timetableInvalidFilter)
    filters[name] = readPositiveId(req.query[name])
  }
  const scope = await resourceScope(req.user)
  const viewScope = req.query.viewScope ?? 'teaching'
  if (!['teaching','classes'].includes(viewScope)) return sendPageError(res, 400, responses.timetableInvalidFilter)
  if (!scope.admin && !scope.teacherId) return sendPageError(res, 404)
  if (!scope.admin && filters.studentId && !canReadStudent(scope, filters.studentId)) return sendPageError(res, 404)
  // Personal student views always intersect with owner pairs or exact assignment pairs,
  // even when mode=rooms, a teacher/course filter is present, or the result is printed.
  const scopedView = !scope.admin && (mode !== 'rooms' || filters.studentId !== undefined)
  const ownOnly = scopedView && viewScope === 'teaching'
  const classOnly = scopedView && viewScope === 'classes'
  if (ownOnly && filters.teacherId && filters.teacherId !== scope.teacherId) return sendPageError(res, 404)
  if (classOnly && filters.courseId && !scope.activeOwnedCourseIds.includes(filters.courseId)) return sendPageError(res, 404)
  const [data, options] = await Promise.all([
    schedule.getSchedule({ day, mode, ...filters, ...(ownOnly ? { teacherId: scope.teacherId } : {}), metadataOnly: !scope.admin, accessScope: scope, viewScope }),
    schedule.filterOptions(scope, ownOnly, { classOnly, studentId: filters.studentId })
  ])
  data.sessions = data.sessions.filter(row => showCancelled || !row.cancelled)
  const days = Array.from({ length: data.range.length }, (_, i) => schedule.shiftDay(data.range.start, i))
  const columns =
    mode === 'rooms'
      ? [...options.rooms, { id: null, name: '未指定教室' }]
          .filter(room => !filters.classroomId || room.id === filters.classroomId)
          .map(room => ({
            date: day,
            name: room.name,
            rows: data.sessions.filter(row => row.ClassroomId === room.id)
          }))
      : days.map(date => ({
          date,
          name: date.slice(5) + '（' + '日一二三四五六'[new Date(date + 'T12:00Z').getUTCDay()] + '）',
          rows: data.sessions.filter(
            row =>
              row.startAt < parseTaipeiDateTime(schedule.shiftDay(date, 1) + 'T00:00') &&
              row.endAt > parseTaipeiDateTime(date + 'T00:00')
          )
        }))
  const link = (date, targetMode=mode) => scheduleUrl({date,mode:targetMode,viewScope,filters,showCancelled})
  return res.render('school/schedule/index', {
    workspaceTitle: '校務課表',
    activeNav: 'timetable',
    day,
    month: day.slice(0,7), showCancelled,
    mode, viewScope, canSelectTeacherScope: !scope.admin,
    ...filters,
    ...options,
    ...(mode === 'month' ? { monthView: true, monthCells: monthGrid(day, data.sessions, showCancelled).map(cell=>({...cell,dayUrl:link(cell.date,'day'),selected:cell.date===day})) } : layoutTimetable(columns)),
    legacy: data.legacy.filter(row => showCancelled || !row.cancelled),
    printSessions:data.sessions,
    previous: link(mode === 'month' ? adjacentMonth(day,-1) : schedule.shiftDay(day, -days.length)),
    next: link(mode === 'month' ? adjacentMonth(day,1) : schedule.shiftDay(day, days.length)),
    today: link(getTaipeiDate())
  })
}

async function editSession(req, res) {
  const { courseId, sessionId } = req.params
  const form = await calendars.getCreateCourseSessionFormData(Number(courseId))
  const row = await schedule.getSessionForEdit(courseId, sessionId)
  if (!form.ok || !canEditScheduledSession(row))
    return sendPageError(res, 404, responses.editSessionNotFoundSession)
  return res.render('admin/calendars/create', {
    ...form,
    workspaceTitle: '調整單堂課',
    editId: row.id,
    selectedRoom: row.ClassroomId,
    teachers: form.teachers.map(t => ({ ...t, isSelected: t.id === row.TeacherId })),
    canSubmit: true,
    version: row.version,
    values: {
      startAt: formatTaipeiDateTime(row.startAt).replace(' ', 'T'),
      endAt: formatTaipeiDateTime(row.endAt).replace(' ', 'T'),
      content: row.content
    }
  })
}

async function moveSession(req, res) {
  const b = req.body
  if (typeof b.version !== 'string' || !/^\d+$/.test(b.version))
    return sendPageError(res, 400, responses.moveSessionInvalidSessionVersion)
  const result = await calendars.createCourseSession(Number(req.params.courseId), {
    startAt: b.startAt,
    endAt: b.endAt,
    content: b.content,
    teacherId: Number(b.teacherId),
    classroomId: b.classroomId ? Number(b.classroomId) : null,
    conflictKey: b.conflictKey, conflictReason: b.conflictReason, actorId: req.user.id, actorSessionVersion: req.user.sessionVersion,
    editing: { id: Number(req.params.sessionId), version: Number(b.version) }
  })
  if (['STUDENT_CONFLICT','SCHEDULE_WARNING'].includes(result.code)) return showWarnings(req, res, result)
  if (result.code === 'STUDENT_ROSTER_REQUIRES_REVIEW') return sendPageError(res,409,'重疊課堂的學生資格或點名資料有歧義，請先核對後再調課。')
  if (result.code === 'TEACHER_LEAVE_CONFLICT') return sendPageError(res,409,'授課教師已有核准請假，請改派或調課。')
  if (result.code === 'INVALID_DURATION') return sendPageError(res, 400, '每堂課只能為 60、90 或 120 分鐘。')
  if (!result.ok)
    return sendPageError(
      res,
      409,
      result.code === 'TIME_CONFLICT'
        ? responses.moveSessionUnchangedTeacherCourseSession
        : responses.moveSessionUnavailableSessionRecordAttendance
    )
  const calendar = `/admin/courses/${Number(req.params.courseId)}/calendar`
  if (res.locals.workspaceNav?.parent?.path === calendar) return res.redirect(303, returnUrl(res.locals.workspaceNav, calendar))
  return res.redirect(303, '/cramschool/timetable?date=' + b.startAt.slice(0, 10))
}
module.exports = { timetable, editSession, moveSession }
