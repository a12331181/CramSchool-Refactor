// Read-only integration smoke against the explicitly configured isolated test DB.
const assert = require('node:assert/strict')
const { getEnvironment, getDatabaseConfig } = require('../config/runtime')
async function main() {
  if (getEnvironment() !== 'test') throw Error('Only isolated test environment is allowed.')
  const config = getDatabaseConfig()
  assert.equal(config.timezone,'+00:00','Student effective-time checks require UTC database timezone')
  const { sequelize, Student, Enrollment, Course } = require('../models')
  const { QueryTypes } = require('sequelize')
  try {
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
    const {getAdminWorkspaceAttendance,getStudentAttendanceHistory}=require('../services/studentService')
    const {readWorkspace,tabs}=require('../services/studentWorkspaceService')
    // This synthetic viewer exists only inside this local CLI; no HTTP session is created.
    const viewer={id:1,isAdmin:true,isActive:true}
    let checked=0
    for(const status of [1,2]) {
      const student=await Student.findOne({where:{status},attributes:['id','status'],order:[['id','ASC']],raw:true})
      if(!student){console.log(`Student status ${status}: no fixture, not checked`);continue}
      for(const tab of tabs)assert.ok(await readWorkspace(student,viewer,{tab,offset:0,attendMonth:''}))
      const periods=await Enrollment.findAll({where:{StudentId:student.id},raw:true})
      const courses=periods.length?await Course.findAll({where:{id:[...new Set(periods.map(p=>p.CourseId))]},attributes:['id'],raw:true}):[]
      const args={studentId:student.id,viewer,periods,courseIds:courses.map(c=>c.id)}
      const full=await getAdminWorkspaceAttendance(args), pending=await getAdminWorkspaceAttendance({...args,pendingOnly:true})
      const keys=rows=>rows.map(a=>`${a.courseId}:${a.calendarId}:${a.status}`).sort()
      assert.deepEqual(keys(pending),keys(full.filter(a=>!a.isCancelled&&a.status==='unmarked')))
      const prior=(await Promise.all(courses.map(c=>getStudentAttendanceHistory({courseId:c.id,studentId:student.id,scope:{admin:true}})))).filter(Boolean).flatMap(h=>h.attends)
      assert.deepEqual(keys(full),keys(prior),'Batched and individual course history must agree')
      checked++;console.log(`Student status ${status}: six workspace tabs and attendance equivalence passed`)
    }
    if(checked!==2){console.error('Incomplete fixture coverage: seed both active and left students in isolated test DB.');process.exitCode=1}
  } finally { await sequelize.close() }
}
main().catch(()=>{console.error('Student database smoke failed. Check isolated test DB, migrations, dependencies and fixture data. No production DB should be used.');process.exitCode=1})
