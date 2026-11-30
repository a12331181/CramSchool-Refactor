const { Router } = require('express')
const { authenticatedAdmin } = require('../middlewares/auth')
const controller = require('../controllers/adminClassroomController')
const router = Router()
router.use(authenticatedAdmin)
router.get('/', controller.list)
router.post('/', controller.create)
router.post('/:id', controller.update)
module.exports = router
