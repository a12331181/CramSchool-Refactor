const {Router}=require('express')
const {authenticatedAdmin}=require('../middlewares/auth')
const c=require('../controllers/salaryController')
const router=Router();router.use(authenticatedAdmin)
router.get('/',c.agreements);router.post('/agreements',c.configure)
module.exports=router
