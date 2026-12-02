const {Router}=require('express')
const {authenticatedAdmin}=require('../middlewares/auth')
const c=require('../controllers/salaryController')
const router=Router();router.use(authenticatedAdmin)
router.get('/',c.agreements);router.post('/agreements',c.configure)
router.get('/preview',c.preview);router.post('/lecturers',c.approveLecturer)
const payroll=require('../controllers/payrollController')
router.get('/statements',payroll.list);router.post('/statements/refresh',payroll.refresh);router.get('/statements/:id',payroll.detail);router.post('/statements/:id/verify',payroll.verify);router.post('/statements/:id/revoke',payroll.revoke);router.post('/statements/:id/events',payroll.record)
module.exports=router
