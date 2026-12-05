const { Router } = require('express')

const studentController = require('../controllers/studentController')
const studentDirectoryController = require('../controllers/studentDirectoryController')

const { authenticated } = require('../middlewares/auth')
const { verifyForm } = require('../middlewares/formSecurity')

const router = Router()

router.get('/', authenticated, studentDirectoryController.getStudentListPage)
router.get('/:studentId', authenticated, studentController.getStudentDetailsPage)
router.post('/:studentId/teaching-note', authenticated, verifyForm, studentController.updateTeachingNote)
router.get(
  '/:studentId/courses/:courseId/attend',
  authenticated,
  studentController.getStudentAttendanceHistoryPage
)

module.exports = router
