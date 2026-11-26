const { Router } = require('express')

const adminUserController = require('../controllers/adminUserController')

const { authenticatedAdmin } = require('../middlewares/auth')

const router = Router()

router.get('/', authenticatedAdmin, adminUserController.getUserListPage)
router.post('/invitations', authenticatedAdmin, adminUserController.createTeacherInvitation)
router.post('/invitations/revoke', authenticatedAdmin, adminUserController.revokeTeacherInvitation)
router.post('/:userId/password-reset', authenticatedAdmin, adminUserController.createPasswordReset)
router.post('/:userId/password-reset/revoke', authenticatedAdmin, adminUserController.revokePasswordReset)
router.put('/:userId/toggleAdmin', authenticatedAdmin, adminUserController.toggleUserAdmin)

router.put('/:userId/activation', authenticatedAdmin, adminUserController.setUserActive)

module.exports = router
