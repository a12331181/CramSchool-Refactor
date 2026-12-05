const express = require('express')

const enrollmentController = require('../controllers/enrollmentController')

const router = express.Router()

router.get('/:studentId/enrolls', enrollmentController.getEnrollmentPage)

router.get('/:studentId/courses/:courseId/enrolls/add', enrollmentController.getAddEnrollmentPreview)

router.post('/:studentId/courses/:courseId/enrolls', enrollmentController.addEnrollment)

router.get('/:studentId/courses/:courseId/enrolls/:enrollmentId/withdraw',enrollmentController.getWithdrawalPreview)

router.delete('/:studentId/courses/:courseId/enrolls', enrollmentController.removeEnrollment)

module.exports = router
