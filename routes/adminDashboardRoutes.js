const { Router } = require('express')

const adminDashboardController = require('../controllers/adminDashboardController')

const { authenticatedAdmin } = require('../middlewares/auth')

const router = Router()

router.get('/', authenticatedAdmin, (req, res) => res.redirect('/admin/cramschool'))
router.get('/audit-logs', authenticatedAdmin, require('../controllers/auditController').list)
router.get('/cramschool', authenticatedAdmin, adminDashboardController.getAdminDashboardPage)

module.exports = router
