const { Router } = require('express')

const teacherController = require('../controllers/teacherController')

const { authenticated } = require('../middlewares/auth')

const router = Router()

const clock = require('../controllers/teacherClockController')
router.get('/work-clock', authenticated, clock.ownList)
router.post('/work-clock', authenticated, clock.clock)
router.post('/work-clock/correction', authenticated, clock.ownCorrection)

const leave = require('../controllers/teacherLeaveController')
router.get('/work-leaves', authenticated, leave.ownList)
router.post('/work-leaves', authenticated, leave.ownSubmit)

const review = require('../controllers/teacherAttendanceReviewController')
router.get('/work-attendance', authenticated, review.ownList)
router.get('/work-attendance/csv', authenticated, review.ownCsv)

router.get('/work-shifts', authenticated, require('../controllers/workShiftController').ownList)

const payroll = require('../controllers/payrollController')
router.get('/payroll', authenticated, payroll.ownList)
router.get('/payroll/:id', authenticated, payroll.ownDetail)
router.get('/', authenticated, teacherController.getTeacherDirectoryPage)

module.exports = router
