const { Op } = require('sequelize')
const { Calendar, Course, Enrollment, Attend, MakeupLesson, SessionEnrollmentGrant } = require('../models')
const { loadSessionGrantRows } = require('./sessionEnrollmentGrantRules')
const { evaluateEnrollmentConflicts } = require('./studentEnrollmentConflictRules')
async function inspectEnrollmentConflicts(studentId, courseId, now, transaction) {
  const periods = await Enrollment.findAll({ where:{StudentId:studentId},raw:true,transaction })
  const makeups = await MakeupLesson.findAll({attributes:['TargetCalendarId'],where:{state:'scheduled'},include:[{model:Attend,attributes:[],where:{StudentId:studentId},required:true}],raw:true,transaction})
  const grantLinks = await SessionEnrollmentGrant.findAll({attributes:['CalendarId'],where:{StudentId:studentId},raw:true,transaction})
  const makeupIds = makeups.map(row=>row.TargetCalendarId).filter(Boolean)
  const sessionIds = [...new Set([...makeupIds,...grantLinks.map(row=>row.CalendarId)])]
  const courseIds = [...new Set([courseId,...periods.map(row=>row.CourseId)])]
  const sessions = await Calendar.findAll({ where:{[Op.and]:[{[Op.or]:[{CourseId:courseIds},{id:sessionIds}]},{[Op.or]:[{endAt:{[Op.gt]:now}},{endAt:null},{startAt:null}]}]},include:[{model:Course,attributes:['name'],required:false}],order:[['id','ASC']],raw:true,nest:true,transaction })
  const grants = await loadSessionGrantRows({SessionEnrollmentGrant,Enrollment},Op,sessions.map(row=>row.id),{studentId,transaction})
  return evaluateEnrollmentConflicts({courseId,now,sessions,periods,grants,makeupIds})
}
module.exports = { inspectEnrollmentConflicts }
