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

router.get('/:teacherId/work-clock', require('../controllers/teacherClockController').adminList)

router.get('/:teacherId', adminTeacherController.getTeacherDetailsPage)

router.get('/:teacherId/edit', adminTeacherController.getEditTeacherPage)

router.put('/:teacherId', adminTeacherController.updateTeacher)

module.exports = router
