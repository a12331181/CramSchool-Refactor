const {recognizeRevenue}=require('./salaryRevenueShareRules')
const {getTaipeiDate}=require('../utils/date')
const {salaryTuitionAllocationService}=require('./salaryTuitionAllocationService')
function createSalaryRevenueShareService(db,allocationService,now=()=>new Date()){
 const {Calendar,SalaryAgreement}=db
 async function read(transaction){const allocation=await allocationService.read(transaction),ids=[...new Set([...allocation.items.flatMap(i=>i.plan.map(p=>p.calendarId)),...allocation.issues.flatMap(i=>i.calendarIds??[])])].filter(id=>Number.isSafeInteger(id)&&id>0),opts={raw:true,transaction};const sessions=ids.length?await Calendar.findAll({...opts,where:{id:ids}}):[],teachers=[...new Set(sessions.map(s=>s.TeacherId))].filter(id=>Number.isSafeInteger(id)&&id>0),agreements=teachers.length?await SalaryAgreement.findAll({...opts,where:{TeacherId:teachers}}):[];return {...recognizeRevenue({allocation,sessions,agreements,today:getTaipeiDate(now())}),sessions}}
 function forTeacher(data,teacherId,month){const calendarIds=new Set(data.sessions.filter(s=>s.TeacherId===teacherId).map(s=>s.id)),rows=data.rows.filter(r=>r.TeacherId===teacherId&&r.month===month),issues=data.issues.filter(i=>i.teacherId===teacherId||(i.calendarIds??[]).some(id=>calendarIds.has(id))||(!i.teacherId&&!(i.calendarIds??[]).some(id=>data.sessions.some(s=>s.id===id&&s.TeacherId))));return {rows:rows.filter(r=>r.amount>=0),differences:rows.filter(r=>r.amount<0),issues}}
 return {read,forTeacher,backfill:options=>allocationService.backfill(options)}
}
function salaryRevenueShareService(){return createSalaryRevenueShareService(require('../models'),salaryTuitionAllocationService())}
module.exports={createSalaryRevenueShareService,salaryRevenueShareService}
