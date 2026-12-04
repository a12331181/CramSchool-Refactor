const express = require('express')

const adminTeacherController = require('../controllers/adminTeacherController')

const { authenticatedAdmin } = require('../middlewares/auth')

const router = express.Router()

router.use(authenticatedAdmin)

router.get('/', adminTeacherController.getTeacherListPage)

const workPolicy = require('../controllers/adminWorkPolicyController')
router.get('/:teacherId/work-policies', workPolicy.list)
router.post('/:teacherId/work-policies', workPolicy.append)

const shifts = require('../controllers/workShiftController')
router.get('/:teacherId/work-shifts', shifts.adminList)
router.post('/:teacherId/work-shifts/template', shifts.configure)
router.post('/:teacherId/work-shifts/generate', shifts.generate)
router.post('/:teacherId/work-shifts/adjust', shifts.adjust)

const clock = require('../controllers/teacherClockController')
router.get('/:teacherId/work-clock', clock.adminList)
router.post('/:teacherId/work-clock/correction', clock.adminCorrection)
router.post('/:teacherId/work-clock/review', clock.reviewCorrection)

const leave = require('../controllers/teacherLeaveController')
router.get('/:teacherId/work-leaves', leave.adminList)
router.post('/:teacherId/work-leaves', leave.adminSubmit)
router.post('/:teacherId/work-leaves/review', leave.review)
router.post('/:teacherId/work-leaves/types', leave.typeChange)

const review = require('../controllers/teacherAttendanceReviewController')
router.get('/work-attendance', review.overview)
router.get('/:teacherId/work-attendance', review.adminList)
router.get('/:teacherId/work-attendance/csv', review.adminCsv)
router.post('/:teacherId/work-attendance/review', review.review)

const employeeSalary = require('../controllers/employeeSalaryController')
router.get('/:teacherId/salary', employeeSalary.list)
router.post('/:teacherId/salary', employeeSalary.configure)

router.get('/:teacherId/payroll', require('../controllers/payrollController').employeeHistory)

router.get('/:teacherId', adminTeacherController.getTeacherDetailsPage)

router.get('/:teacherId/edit', adminTeacherController.getEditTeacherPage)

router.put('/:teacherId', adminTeacherController.updateTeacher)

module.exports = router
