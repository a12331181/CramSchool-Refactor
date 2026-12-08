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
  const sessions = await Calendar.findAll({ where:{[Op.and]:[{[Op.or]:[{CourseId:courseIds},{id:sessionIds}]},{[Op.or]:[{endAt:{[Op.gt]:now}},{startAt:{[Op.gte]:now}},{endAt:null},{startAt:null}]}]},include:[{model:Course,attributes:['name'],required:false}],order:[['id','ASC']],raw:true,nest:true,transaction })
  const grants = await loadSessionGrantRows({SessionEnrollmentGrant,Enrollment},Op,sessions.map(row=>row.id),{studentId,transaction})
  const result=evaluateEnrollmentConflicts({courseId,now,sessions,periods,grants,makeupIds})
  // A scheduled makeup with no target is not a trustworthy timetable. Past targets
  // may be absent from the future query; inspect only missing links before blocking.
  if(makeups.some(row=>!row.TargetCalendarId))result.review.push('補課缺少場次')
  // Bind the actual relevant schedule, not merely its count or conflict status.
  // Sort by stable IDs so database row ordering alone does not invalidate a preview.
  const ordered = rows => rows.slice().sort((a,b)=>(a.id??a.TargetCalendarId??a.CalendarId)-(b.id??b.TargetCalendarId??b.CalendarId))
  result.evidence = [ordered(periods), ordered(makeups), ordered(grantLinks), ordered(grants),
    sessions.map(s=>[s.id,s.CourseId,s.TeacherId,s.ClassroomId,s.sessionKind,s.status,s.startAt,s.endAt,s.date,s.version]), result.review, result.conflicts, result.scheduledCount]
  return result
}
module.exports = { inspectEnrollmentConflicts }
