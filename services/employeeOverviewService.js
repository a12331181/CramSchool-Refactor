const { isEnabled } = require('../utils/accountLifecycle')
const { validDate } = require('../utils/workPolicy')
const { formatTaipeiDateTime, parseTaipeiDateTime } = require('../utils/date')
const { addDays, displayDay, validIntervals } = require('../utils/shiftPlan')
const { PUBLICATION, isPublished } = require('./payrollPublicationRules')

function createEmployeeOverviewService({ Teacher, TeacherShift, TeacherClockCorrection, TeacherLeaveRequest, Calendar, Course, PayrollStatement, Op }) {
  async function summary(viewer, day, effectivePolicyId) {
    if (!isEnabled(viewer) || !validDate(day)) return null
    // Even administrators must resolve their own teacher here; no caller-supplied employee ID.
    const teacher = await Teacher.findOne({where:{UserId:viewer.id},attributes:['id'],raw:true})
    if (!teacher) return null
    const where = { TeacherId:teacher.id }, pending = { ...where, status:'pending' }
    const [shift, sessions, corrections, leaves, latest] = await Promise.all([
      TeacherShift.findOne({where:{...where,workDate:day},attributes:['segments','TeacherWorkPolicyId'],raw:true}),
      Calendar.findAll({where:{...where,status:['scheduled','completed'],startAt:{[Op.lt]:parseTaipeiDateTime(`${addDays(day,1)}T00:00`)},endAt:{[Op.gt]:parseTaipeiDateTime(`${day}T00:00`)}},attributes:['id','startAt','endAt','status'],include:[{model:Course,attributes:['name'],required:false}],order:[['startAt','ASC'],['id','ASC']],limit:21,raw:true}),
      TeacherClockCorrection.count({where:pending}), TeacherLeaveRequest.count({where:pending}),
      PayrollStatement.findOne({where:{...where,status:'verified',publicationStatus:{[Op.in]:[PUBLICATION.LEGACY,PUBLICATION.PUBLISHED]}},attributes:['id','salaryMonth','status','publicationStatus'],order:[['salaryMonth','DESC']],raw:true})
    ])
    const shiftText = !shift ? '尚無預定班次紀錄' : !effectivePolicyId || shift.TeacherWorkPolicyId !== effectivePolicyId || !validIntervals(shift.segments) ? '班次與制度待核對' : displayDay(shift.segments) || '無預定班次'
    return {shiftText, sessions:sessions.slice(0,20).map(s=>({name:s['Course.name']??'課程待核對',start:formatTaipeiDateTime(new Date(s.startAt)),end:formatTaipeiDateTime(new Date(s.endAt)),status:s.status==='completed'?'已完成':'已排定'})), moreSessions:sessions.length>20, corrections, leaves,
      latest:isPublished(latest)?{month:latest.salaryMonth,href:`/cramschool/teachers/payroll/${latest.id}`}:null}
  }
  return { summary }
}
function employeeOverviewService(){return createEmployeeOverviewService({...require('../models'),Op:require('sequelize').Op})}
module.exports={createEmployeeOverviewService,employeeOverviewService}
