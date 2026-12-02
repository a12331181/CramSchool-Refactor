const { Router } = require('express')

const announcement = require('../controllers/announcementController')
const diaryController = require('../controllers/diaryController')
const makeup = require('../controllers/makeupController')
const meetingController = require('../controllers/meetingController')
const { download } = require('../controllers/recordAttachmentController')
const schoolController = require('../controllers/schoolController')
const timetable = require('../controllers/timetableController')

const { authenticated, authenticatedAdmin } = require('../middlewares/auth')
const { verifyForm } = require('../middlewares/formSecurity')
const recordUpload = require('../middlewares/recordUpload')

const router = Router()
const inventory = require('../controllers/inventoryController')
router.get('/inventory', authenticated, inventory.list)
router.get('/inventory/:courseId', authenticated, inventory.read)
router.get('/inventory/:courseId/:itemId', authenticated, inventory.read)
router.post('/inventory/:courseId', authenticatedAdmin, inventory.create)
router.post('/inventory/:courseId/:itemId', authenticatedAdmin, inventory.edit)
router.get('/inventory/:courseId/:itemId/transfer', authenticatedAdmin, inventory.transferForm)
router.post('/inventory/:courseId/:itemId/transfer', authenticatedAdmin, inventory.transfer)

router.get('/makeups', authenticatedAdmin, makeup.list)
router.post('/makeups/:id', authenticatedAdmin, makeup.update)

router.get('/student-attendance-analysis', authenticatedAdmin, require('../controllers/studentAttendanceAnalysisController').report)

router.get('/timetable', authenticated, timetable.timetable)
router.post('/timetable/rooms', authenticatedAdmin, require('../controllers/adminClassroomController').create)

router.get('/announcements', authenticated, announcement.list)
router.post('/announcements', authenticatedAdmin, announcement.save)
router.post('/announcements/:id', authenticatedAdmin, announcement.save)
router.delete('/announcements/:id', authenticatedAdmin, announcement.save)

router.get('/', authenticated, schoolController.getHomePage)
router.get('/introduction', authenticated, schoolController.getIntroductionPage)
router.get('/meetings', authenticated, meetingController.getMeetingListPage)
router.get('/meetings/create', authenticated, meetingController.getCreateMeetingPage)
router.get('/meetings/:meetingId', authenticated, meetingController.getMeetingDetailsPage)
router.post('/meetings', authenticated, meetingController.authorizeMeetingCreate, recordUpload, verifyForm, meetingController.createMeeting)
router.get('/meetings/:meetingId/edit', authenticated, meetingController.getEditMeetingPage)
router.post('/meetings/:meetingId/edit', authenticated, meetingController.authorizeMeetingEdit, recordUpload, verifyForm, meetingController.updateMeeting)
router.delete('/meetings/:meetingId', authenticatedAdmin, meetingController.deleteMeeting)
router.delete('/diaries/:diaryId', authenticated, diaryController.deleteDiary)
router.get('/diaries', authenticated, diaryController.getDiaryListPage)
router.get('/courses/:courseId/diaries', authenticated, diaryController.getCourseDiariesPage)
router.get('/courses/:courseId/diaries/create', authenticated, diaryController.getCreateDiaryPage)
router.post(
  '/courses/:courseId/diaries',
  authenticated,
  diaryController.authorizeDiaryCreate,
  recordUpload,
  verifyForm,
  diaryController.createDiary
)
router.get(
  '/courses/:courseId/diaries/:diaryId',
  authenticated,
  diaryController.getDiaryDetailsPage
)
router.get('/courses/:courseId/diaries/:diaryId/edit',authenticated,diaryController.getEditDiaryPage)
router.post('/courses/:courseId/diaries/:diaryId/edit',authenticated,diaryController.authorizeDiaryEdit,recordUpload,verifyForm,diaryController.updateDiary)
router.delete('/courses/:courseId/diaries/:diaryId', authenticated, diaryController.deleteDiary)

router.get('/meetings/:meetingId/attachments/:fileId', authenticated, download)
router.get('/courses/:courseId/diaries/:diaryId/attachments/:fileId', authenticated, download)

module.exports = router
