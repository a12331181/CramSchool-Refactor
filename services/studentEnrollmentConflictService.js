const { Op } = require('sequelize')
const { Calendar, Course, Enrollment, Attend, MakeupLesson, SessionEnrollmentGrant } = require('../models')
const { loadSessionGrantRows } = require('./sessionEnrollmentGrantRules')
const { evaluateEnrollmentConflicts } = require('./studentEnrollmentConflictRules')
const { isStandaloneMakeup } = require('../utils/sessionKind')
const { validInstant } = require('./courseSessionEnrollmentRules')
const { formatTaipeiDateTime } = require('../utils/date')
async function inspectEnrollmentConflicts(studentId, courseId, now, transaction) {
  const periods = await Enrollment.findAll({ where:{StudentId:studentId},raw:true,transaction })
  const makeups = await MakeupLesson.findAll({attributes:['TargetCalendarId'],where:{state:'scheduled'},include:[{model:Attend,attributes:[],where:{StudentId:studentId},required:true}],raw:true,transaction})
  const grantLinks = await SessionEnrollmentGrant.findAll({attributes:['CalendarId'],where:{StudentId:studentId},raw:true,transaction})
  const attendanceLinks = await Attend.findAll({attributes:['id','CalendarId','EnrollmentId','status','version'],where:{StudentId:studentId},include:[{model:Calendar,attributes:[],required:true,where:{[Op.or]:[{endAt:{[Op.gt]:now}},{startAt:{[Op.gte]:now}},{endAt:null},{startAt:null}]}}],raw:true,transaction})
  const attendanceIds = attendanceLinks.map(row=>row.CalendarId).filter(Boolean)
  const makeupIds = makeups.map(row=>row.TargetCalendarId).filter(Boolean)
  const sessionIds = [...new Set([...makeupIds,...attendanceIds,...grantLinks.map(row=>row.CalendarId)])]
  const courseIds = [...new Set([courseId,...periods.map(row=>row.CourseId)])]
  const sessions = await Calendar.findAll({ where:{[Op.and]:[{[Op.or]:[{CourseId:courseIds},{id:sessionIds}]},{[Op.or]:[{endAt:{[Op.gt]:now}},{startAt:{[Op.gte]:now}},{endAt:null},{startAt:null}]}]},include:[{model:Course,attributes:['name'],required:false}],order:[['id','ASC']],raw:true,nest:true,transaction })
  const grants = await loadSessionGrantRows({SessionEnrollmentGrant,Enrollment},Op,sessions.map(row=>row.id),{studentId,transaction})
  const result=evaluateEnrollmentConflicts({courseId,now,sessions,periods,grants,makeupIds,attendanceIds})
  // A scheduled makeup with no target is not a trustworthy timetable. Past targets
  // may be absent from the future query; inspect only missing links before blocking.
  if(makeups.some(row=>!row.TargetCalendarId))result.review.push('補課缺少場次')
  // Bind the actual relevant schedule, not merely its count or conflict status.
  // Sort by stable IDs so database row ordering alone does not invalidate a preview.
  const ordered = rows => rows.slice().sort((a,b)=>(a.id??a.TargetCalendarId??a.CalendarId)-(b.id??b.TargetCalendarId??b.CalendarId))
  result.evidence = [ordered(periods), ordered(makeups), ordered(grantLinks), ordered(grants), ordered(attendanceLinks),
    sessions.map(s=>[s.id,s.CourseId,s.TeacherId,s.ClassroomId,s.sessionKind,s.status,s.startAt,s.endAt,s.date,s.version]), result.review, result.conflicts, result.scheduledCount]
  // Actual future regular sessions, not the recurring descriptive Course.time.
  result.upcomingSessions = sessions.filter(s=>s.CourseId===courseId&&!isStandaloneMakeup(s)&&['scheduled','completed'].includes(s.status)&&validInstant(s.startAt)&&validInstant(s.endAt)&&s.startAt>=now&&s.endAt>s.startAt).sort((a,b)=>a.startAt-b.startAt||a.id-b.id).slice(0,10).map(s=>({id:s.id,start:formatTaipeiDateTime(s.startAt),end:formatTaipeiDateTime(s.endAt)}))
  result.moreSessions = result.scheduledCount > result.upcomingSessions.length
  return result
}
module.exports = { inspectEnrollmentConflicts }
