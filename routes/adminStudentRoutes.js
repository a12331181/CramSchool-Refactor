const express = require('express')

const adminStudentController = require('../controllers/adminStudentController')
const studentDirectoryController = require('../controllers/studentDirectoryController')

const { verifyForm } = require('../middlewares/formSecurity')
const upload = require('../middlewares/upload')

const router = express.Router()

router.get('/', studentDirectoryController.getAdminStudentListPage)

router.get('/promotion', adminStudentController.getGradePromotionPage)
router.post('/promotion', adminStudentController.promoteGrades)

router.get('/create', adminStudentController.getCreateStudentPage)

router.post('/', upload.single('image'), verifyForm, adminStudentController.createStudent)

router.get('/:studentId', adminStudentController.getStudentDetailsPage)

router.get('/:studentId/departure', adminStudentController.getDeparturePage)
router.post('/:studentId/departure', verifyForm, adminStudentController.departStudent)

router.get('/:studentId/reactivate', adminStudentController.getReactivateStudentPage)
router.post('/:studentId/reactivate', verifyForm, adminStudentController.reactivateStudent)

router.get('/:studentId/delete', adminStudentController.getDeleteStudentPage)

router.get('/:studentId/edit', adminStudentController.getEditStudentPage)

router.put('/:studentId', upload.single('image'), verifyForm, adminStudentController.updateStudent)

router.delete('/:studentId', adminStudentController.deleteStudent)

module.exports = router
