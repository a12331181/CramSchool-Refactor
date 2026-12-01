const { Router } = require('express')

const teacherController = require('../controllers/teacherController')

const { authenticated } = require('../middlewares/auth')

const router = Router()

router.get('/work-shifts', authenticated, require('../controllers/workShiftController').ownList)

router.get('/', authenticated, teacherController.getTeacherDirectoryPage)

module.exports = router
