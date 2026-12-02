const {createExpenseService}=require('./expenseService')
const {calculateFixed,interval}=require('./salaryCalculationRules')
const {teachingRate}=require('./salaryAgreementRules')
const {getTaipeiDate,getTaipeiMonthRange}=require('../utils/date')
const {readReason}=require('../utils/accountLifecycle')
const {id,month,ok,fail}=require('./expenseRules')
const {lockScheduleWrites}=require('../utils/scheduleWriteLock')
function createSalaryCalculationService(db,attendanceService,now=()=>new Date()){
 const {sequelize,Teacher,SalaryAgreement,Calendar,LecturerApproval,Op}=db,s=createExpenseService(db,now)
 async function readFixed(teacherId,m,transaction){const range=getTaipeiMonthRange(m),opts={raw:true,transaction};const [agreements,sessions,lecturers,attendance]=await Promise.all([SalaryAgreement.findAll({...opts,where:{TeacherId:teacherId}}),Calendar.findAll({...opts,where:{TeacherId:teacherId,status:'completed',[Op.or]:[{startAt:{[Op.lt]:range.nextMonthStartAt},endAt:{[Op.gt]:range.monthStartAt}},{startAt:null},{endAt:null}]}}),LecturerApproval.findAll({...opts,where:{TeacherId:teacherId}}),attendanceService.readMonth(teacherId,m,{transaction})]);return calculateFixed({teacherId,month:m,agreements,sessions,attendance,lecturers})}
 async function preview(viewer,teacherId,m){if(!id(teacherId)||!month(m)||m>=getTaipeiDate(now()).slice(0,7))return null;return sequelize.transaction(async transaction=>{if(!await s.admin(viewer,transaction))return null;const teacher=await Teacher.findByPk(teacherId,{raw:true,transaction,attributes:['id','name']});return teacher?{teacher,month:m,...await readFixed(teacherId,m,transaction)}:null})}
 async function approveLecturer(viewer,body){const sessionId=id(body.CalendarId),reason=readReason(body.reason);if(!sessionId||!reason)return fail('INVALID');return s.write(viewer,async ctx=>{const {locked,transaction,user}=ctx;await lockScheduleWrites(sequelize,transaction);const session=await Calendar.findByPk(sessionId,locked);const span=session&&interval(session);if(!span||session.status!=='completed'||!session.TeacherId)return fail('INVALID_SESSION');const agreements=await SalaryAgreement.findAll({...locked,raw:true,where:{TeacherId:session.TeacherId}}),rate=teachingRate(agreements,session.CourseId,getTaipeiDate(new Date(span[0])));if(rate?.kind!=='lecturer')return fail('INVALID_RATE');const old=await LecturerApproval.findOne({...locked,where:{CalendarId:sessionId}});if(old)return old.TeacherId===session.TeacherId&&old.SalaryAgreementId===rate.id?ok({id:old.id,replay:true}):fail('APPROVAL_CONFLICT');const row=await LecturerApproval.create({CalendarId:sessionId,TeacherId:session.TeacherId,SalaryAgreementId:rate.id,actorId:user.id,reason,recordedAt:now()},{transaction});await s.audit(ctx,'LecturerApproval',row.id,'approve',null,row.get({plain:true}),reason);return ok({id:row.id})})}
 return {readFixed,preview,approveLecturer}
}
function salaryCalculationService(){return createSalaryCalculationService({...require('../models'),Op:require('sequelize').Op},require('./teacherAttendanceReviewService').teacherAttendanceReviewService())}
module.exports={createSalaryCalculationService,salaryCalculationService}
