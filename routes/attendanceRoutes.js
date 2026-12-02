const { Router } = require('express')

const attendanceController = require('../controllers/attendanceController')

const { authenticated } = require('../middlewares/auth')

const router = Router()

router.get('/', authenticated, attendanceController.getAttendanceHomePage)
router.get(
  '/courses/:courseId/sessions',
  authenticated,
  attendanceController.getCourseAttendanceSessionsPage
)
router.get(
  '/courses/:courseId/calendar/:calendarId/students',
  authenticated,
  attendanceController.getAttendanceRosterPage
)
router.post(
  '/courses/:courseId/calendar/:calendarId/students/:studentId',
  authenticated,
  attendanceController.recordAttendance
)
router.put(
  '/courses/:courseId/calendar/:calendarId/students/:studentId',
  authenticated,
  attendanceController.updateAttendance
)
router.get(
  '/courses/:courseId/calendar/:calendarId/students/:studentId/history',
  authenticated,
  attendanceController.getAttendanceHistoryPage
)

router.post('/courses/:courseId/calendar/:calendarId/makeups/:makeupId', authenticated, attendanceController.markMakeupAttempt)

router.post('/courses/:courseId/calendar/:calendarId/makeups/:makeupId/attempts/:attemptId/correct', authenticated, attendanceController.correctCompletedMakeup)

router.post('/courses/:courseId/calendar/:calendarId/eligibility', authenticated, attendanceController.grantSessionEligibility)

module.exports = router
