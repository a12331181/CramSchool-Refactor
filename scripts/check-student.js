// Read-only integration smoke against the explicitly configured isolated test DB.
const assert = require('node:assert/strict')
const { stage: logStage, failure } = require('./health-check-runner')
const { getEnvironment, getDatabaseConfig } = require('../config/runtime')
const {displayTime}=require('../services/studentAttendancePageRules')
const key=row=>`${row.courseId}:${row.calendarId}:${row.status}`
function assertAttendancePage(full,page,{offset=0,limit=20,month='',courseId}={}) {
  const filtered=full.map(row=>({...row,time:displayTime(row)})).filter(row=>(!month||row.time.startsWith(month))&&(!courseId||row.courseId===courseId)).sort((a,b)=>b.time.localeCompare(a.time)||b.calendarId-a.calendarId)
  assert.equal(new Set(full.map(row=>`${row.courseId}:${row.calendarId}`)).size,full.length,'Duplicate calendar history')
  assert.equal(page.count,filtered.length,'Attendance filtered count')
  assert.equal(page.pendingCount,full.filter(row=>!row.isCancelled&&row.status==='unmarked').length,'Global pending count')
  assert.deepEqual(page.rows,filtered.slice(offset,offset+limit),'Attendance page content and order')
  const labels=[['出席','present'],['請假','excused'],['曠課','absent'],['待點名','unmarked'],['授課中','in_progress'],['尚未開始','not_started'],['待核對','review']]
  assert.deepEqual(page.attendanceSummary,labels.map(([label,status])=>({label,count:filtered.filter(row=>!row.isCancelled&&row.status===status).length})),'Attendance summary')
}
function assertBillingPage(full,page,offset=0,limit=20) {
  assert.ok(full.ok&&page.ok,'Billing query must succeed')
  const issued=full.rows.filter(row=>row.bill.status==='issued')
  assert.ok(issued.every(row=>row.paymentStatus?.ok&&Number.isSafeInteger(row.paymentStatus.remainingAmount)&&row.paymentStatus.remainingAmount>=0),'Unverified issued balance')
  const total=issued.reduce((sum,row)=>sum+row.paymentStatus.remainingAmount,0)
  assert.ok(Number.isSafeInteger(total),'Unsafe balance')
  assert.equal(page.balance,total,'Global issued balance')
  assert.equal(page.count,full.rows.length,'Billing count')
  assert.equal(new Set(full.rows.map(row=>row.bill.id)).size,full.rows.length,'Duplicate bill history')
  assert.deepEqual(page.rows.map(row=>row.bill.id),full.rows.slice(offset,offset+limit).map(row=>row.bill.id),'Billing page content and order')
}
// A successful empty deep page does not exercise the deep-page selection path.
function missingFixtureCoverage({checked,attendanceBoundary,billingBoundary,issuedSeen,deepAttendanceBoundary,courseHistoryBoundary}) {
  return [
    [checked===2,'one active and one left student'],
    [attendanceBoundary,'>20 attendance rows for one student'],
    [billingBoundary,'>20 bills for one student'],
    [issuedSeen,'at least one issued bill'],
    [deepAttendanceBoundary,'>100 attendance rows for one student'],
    [courseHistoryBoundary,'>20 attendance rows in one student/course history']
  ].filter(([ok])=>!ok).map(([,description])=>description)
}
let currentStage = 'environment'
function enter(name) { currentStage = name; logStage('check-student', name) }
async function main() {
  enter('environment')
  if (getEnvironment() !== 'test') throw Error('Only isolated test environment is allowed.')
  const config = getDatabaseConfig()
  assert.equal(config.timezone,'+00:00','Student effective-time checks require UTC database timezone')
  const { sequelize, Student, Enrollment, Course } = require('../models')
  const { QueryTypes } = require('sequelize')
  try {
    enter('connection and migration schema')
    const columns = await sequelize.query('SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS defaultValue FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :table AND COLUMN_NAME IN (:columns)', { replacements:{table:'Students',columns:['teachingNote','administrativeNote','version','lastGradePromotionSchoolYear']},type:QueryTypes.SELECT })
    const map = new Map(columns.map(row=>[row.name,row]))
    for (const name of ['teachingNote','administrativeNote']) {
      assert.equal(map.get(name)?.type.toLowerCase(),'text',`${name}: type`)
      assert.equal(map.get(name)?.nullable,'YES',`${name}: nullable`)
    }
    assert.match(map.get('version')?.type.toLowerCase()||'',/^int(?:\(\d+\))? unsigned$/)
    assert.equal(map.get('version')?.nullable,'NO');assert.equal(String(map.get('version')?.defaultValue),'0')
    assert.match(map.get('lastGradePromotionSchoolYear')?.type.toLowerCase()||'',/^smallint(?:\(\d+\))? unsigned$/)
    assert.equal(map.get('lastGradePromotionSchoolYear')?.nullable,'YES')
    console.log('Student migration columns: passed')
    const {getAdminWorkspaceAttendance,getAdminWorkspaceAttendancePage,getStudentAttendanceHistory}=require('../services/studentService')
    const {readWorkspace,tabs}=require('../services/studentWorkspaceService')
    // This synthetic viewer exists only inside this local CLI; no HTTP session is created.
    const viewer={id:1,isAdmin:true,isActive:true}
    const {getStudentWorkspaceBilling,getStudentTuitionHistory}=require('../services/tuitionReportService')
    let checked=0, attendanceBoundary=false, billingBoundary=false, issuedSeen=false, deepAttendanceBoundary=false, courseHistoryBoundary=false
    // Use a fixed clock for comparisons. Run against a quiet, synthetic test DB.
    for(const status of [1,2]) {
      enter(`student status ${status}: workspace`)
      const student=await Student.findOne({where:{status},attributes:['id','status'],order:[['id','ASC']],raw:true})
      if(!student){console.log(`Student status ${status}: no fixture, not checked`);continue}
      for(const tab of tabs)assert.ok(await readWorkspace(student,viewer,{tab,offset:0,attendMonth:''}))
      const periods=await Enrollment.findAll({where:{StudentId:student.id},raw:true})
      const courses=periods.length?await Course.findAll({where:{id:[...new Set(periods.map(p=>p.CourseId))]},attributes:['id'],raw:true}):[]
      const args={studentId:student.id,viewer,periods,courseIds:courses.map(c=>c.id),now:new Date()}
      enter(`student status ${status}: attendance`)
      const full=await getAdminWorkspaceAttendance(args), pending=await getAdminWorkspaceAttendance({...args,pendingOnly:true})
      const keys=rows=>rows.map(key).sort()
      assert.deepEqual(keys(pending),keys(full.filter(a=>!a.isCancelled&&a.status==='unmarked')))
      const prior=[]
      for(const course of courses){
        const query={courseId:course.id,studentId:student.id,scope:{admin:true}}
        const history=await getStudentAttendanceHistory(query)
        assert.ok(history)
        prior.push(...history.attends)
        courseHistoryBoundary ||= history.attends.length>20
        for(const offset of [0,20,100]){
          const page=await getStudentAttendanceHistory({...query,offset,limit:20})
          assert.equal(page.count,history.attends.length,'Course attendance history count')
          assert.deepEqual(page.attends,history.attends.slice(offset,offset+20),'Course attendance page content and order')
        }
      }
      assert.deepEqual(keys(full),keys(prior),'Batched and individual course history must agree')
      for(const offset of [0,20,100]) assertAttendancePage(full,await getAdminWorkspaceAttendancePage({...args,offset}),{offset})
      const month=full.map(displayTime).find(value=>/^\d{4}-\d{2}/.test(value))?.slice(0,7)
      if(month&&courses.length){const filters={month,courseId:courses[0].id};assertAttendancePage(full,await getAdminWorkspaceAttendancePage({...args,...filters}),filters)}
      attendanceBoundary ||= full.length>20
      deepAttendanceBoundary ||= full.length>100
      enter(`student status ${status}: billing`)
      const bills=await getStudentTuitionHistory({studentId:student.id})
      for(const offset of [0,20]) assertBillingPage(bills,await getStudentWorkspaceBilling({studentId:student.id,offset,includeRows:true}),offset)
      billingBoundary ||= bills.rows.length>20
      issuedSeen ||= bills.rows.some(row=>row.bill.status==='issued')
      checked++;console.log(`Student status ${status}: six workspace tabs, attendance and billing equivalence passed (attendance=${full.length}, bills=${bills.rows.length})`)
    }
    enter('fixture coverage')
    const missing=missingFixtureCoverage({checked,attendanceBoundary,billingBoundary,issuedSeen,deepAttendanceBoundary,courseHistoryBoundary})
    if(missing.length){console.error('Incomplete fixture coverage for first active/left students by ID: '+missing.join('; '));process.exitCode=1}
  } finally { logStage('check-student', 'connection cleanup'); await sequelize.close() }
}
if(require.main===module)main().catch(error=>{failure('check-student',currentStage,error);process.exitCode=1})
module.exports={assertAttendancePage,assertBillingPage,missingFixtureCoverage}
