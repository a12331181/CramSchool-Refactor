const { Router } = require('express')

const teacherController = require('../controllers/teacherController')

const { authenticated } = require('../middlewares/auth')

const router = Router()

const clock = require('../controllers/teacherClockController')
router.get('/work-clock', authenticated, clock.ownList)
router.post('/work-clock', authenticated, clock.clock)
router.post('/work-clock/correction', authenticated, clock.ownCorrection)

router.get('/work-shifts', authenticated, require('../controllers/workShiftController').ownList)

router.get('/', authenticated, teacherController.getTeacherDirectoryPage)

module.exports = router
