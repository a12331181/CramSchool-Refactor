const { Router } = require('express')

const { authenticatedAdmin } = require('../middlewares/auth')

const router = Router()

router.get('/', authenticatedAdmin, (req, res) => res.redirect('/cramschool'))
router.get('/audit-logs', authenticatedAdmin, require('../controllers/auditController').list)
router.get('/cramschool', authenticatedAdmin, (req, res) => res.redirect('/cramschool'))

module.exports = router
