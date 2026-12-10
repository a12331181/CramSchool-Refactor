// Read-only administrator workspace: reuse authoritative enrollment, attendance and billing readers.
const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const { getTaipeiDate, formatTaipeiDateTime } = require('../utils/date')
const { getAdminWorkspaceAttendancePage } = require('./studentService')
const { getStudentWorkspaceBilling } = require('./tuitionReportService')
const { list: listMakeups } = require('./makeupService')
const { categories, readMakeupSummary } = require('./makeupReadRules')
const { currentMemberships, historicalMembershipStates } = require('./currentEnrollmentRules')
const { ENROLLMENT_PERIOD_FIELDS } = require('./courseSessionEnrollmentRules')
const { presentAudit } = require('./auditQueryService')
const { accountLabel } = require('../utils/accountLabel')
const {studentAttendanceLabels:labels}=require('./studentAttendanceState')
const STATUS = require('../constants/studentStatus')
const models = require('../models')
const tabs = ['profile','courses','attendance','makeup','billing','audit']
const pageSize = 20
const amount = n => Number.isSafeInteger(n) && n >= 0 ? `NT$ ${n.toLocaleString('en-US')}` : '待核對'
async function readWorkspace(student, viewer, options) {
  if (!isEffectiveAdmin(viewer)) return null
  const { Enrollment, Course, sequelize, AuditLog, User } = models
  const now = new Date()
  const periods = await Enrollment.findAll({where:{StudentId:student.id},attributes:['id','StudentId','CourseId',...ENROLLMENT_PERIOD_FIELDS],raw:true,order:[['id','DESC']]})
  const ids = [...new Set(periods.map(p=>p.CourseId))]
  const courses = ids.length ? await Course.findAll({where:{id:ids},attributes:['id','courseNo','name','isActive','type','price'],raw:true}) : []
  const courseMap = new Map(courses.map(c=>[c.id,c]))
  const current = student.status===STATUS.ACTIVE ? currentMemberships(periods,now).filter(p=>courseMap.get(p.CourseId)?.isActive) : []
  const currentIds = new Set(current.map(p=>p.id))
  const historicalStates = options.tab==='courses' ? historicalMembershipStates(periods,now) : null
  const history = historicalStates ? periods.filter(p=>!currentIds.has(p.id)).map(p=>({id:p.id,name:courseMap.get(p.CourseId)?.name||`課程 #${p.CourseId}`,start:formatTaipeiDateTime(p.startsAt)||p.startsOn||'待核對',end:formatTaipeiDateTime(p.endsAt)||p.endsOn||'待核對',status:courseMap.has(p.CourseId)&&historicalStates.get(p.id)==='ended'?'已結束':'待核對'})) : []
  const currentCourses = current.map(p=>({...courseMap.get(p.CourseId),enrollmentId:p.id,start:formatTaipeiDateTime(p.startsAt)||p.startsOn||'待核對'}))
  // Include all known course histories for the pending count, not only currently enrolled courses.
  const [attendancePage, billing, compensation] = await Promise.all([
    getAdminWorkspaceAttendancePage({studentId:student.id,viewer,periods,courseIds:courses.map(c=>c.id),now,pendingOnly:options.tab!=='attendance',offset:options.offset,limit:pageSize,month:options.attendMonth,courseId:options.attendCourse}),
    getStudentWorkspaceBilling({studentId:student.id,offset:options.offset,limit:pageSize,includeRows:options.tab==='billing'}),
    readMakeupSummary(sequelize,student.id)
  ])
  const pendingMakeups=compensation.pending+compensation.scheduled
  const absenceDecisions=compensation.unreviewed, compensationReview=compensation.review
  const balance = billing.ok ? billing.balance : null
  const result={currentCourses,history,pendingCount:attendancePage.pendingCount,pendingMakeups,absenceDecisions,compensationReview,hasPending:attendancePage.pendingCount>0||pendingMakeups>0||absenceDecisions>0||compensationReview>0||balance!==0,balanceText:amount(balance),hasBalance:balance!==0,courseOptions:courses.map(c=>({id:c.id,name:c.name,selected:c.id===options.attendCourse})),attendMonth:options.attendMonth,attendCourse:options.attendCourse}
  if(options.tab==='attendance'){
    result.rows=attendancePage.rows.map(a=>({...a,courseName:courseMap.get(a.courseId)?.name,statusText:a.isCancelled?'課堂已取消':a.isOverdue?'逾期待點名':(Object.hasOwn(labels,a.status)?labels[a.status]:'待核對')}))
    result.count=attendancePage.count
    result.attendanceSummary=attendancePage.attendanceSummary
  } else if(options.tab==='makeup'){
    const data=await listMakeups({studentId:student.id,date:getTaipeiDate(now),offset:options.offset,limit:pageSize,resolution:options.makeupResolution || undefined,readOnlySummary:true})
    result.rows=data.rows;result.count=data.count
    result.makeupGroups=groupMakeupRows(data.rows,options.makeupResolution)
  } else if(options.tab==='billing'){
    result.billingUnavailable=!billing.ok
    result.rows=billing.ok?billing.rows.map(r=>({id:r.bill.id,number:r.bill.billNo||r.bill.draftNo,month:r.bill.billingMonth,status:({issued:'正式帳單',draft:'草稿',void:'已作廢'})[r.bill.status]||'待核對',total:amount(r.amount),paid:r.bill.status==='issued'?amount(r.paymentStatus?.ok?r.paymentStatus.paidAmount:null):'—',remaining:r.bill.status==='issued'?amount(r.paymentStatus?.ok?r.paymentStatus.remainingAmount:null):'—',refund:r.bill.status==='issued'?amount(r.refunds?.ok?r.refunds.refundedAmount:null):'—'})):[]
    result.count=billing.ok?billing.count:0
  } else if(options.tab==='audit'){
    const data=await AuditLog.findAndCountAll({where:{entityType:'Student',entityId:student.id},raw:true,order:[['occurredAt','DESC'],['id','DESC']],limit:pageSize,offset:options.offset})
    const actorIds=[...new Set(data.rows.map(r=>r.actorId))]
    const accounts=actorIds.length?await User.findAll({where:{id:actorIds},attributes:['id','name','userNo'],raw:true}):[]
    const people=new Map(accounts.map(a=>[a.id,accountLabel(a)]))
    result.rows=data.rows.map(r=>presentAudit(r,people));result.count=data.count
  }
  return result
}
// Group only the SQL-paginated rows; labels explicitly describe this page, not global totals.
function groupMakeupRows(rows,filter) {
  const groups=Object.entries(categories).map(([key,label])=>({key,label,rows:[]}))
  for(const row of rows){(groups.find(g=>g.key===row.category)||groups.find(g=>g.key==='review')).rows.push(row)}
  return groups.filter(g=>g.rows.length||g.key===filter)
}
module.exports={readWorkspace,tabs,pageSize,groupMakeupRows}
