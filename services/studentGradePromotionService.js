const { randomUUID } = require('node:crypto')
const { Student, User, AuditLog, sequelize } = require('../models')
const { lockScheduleWrites } = require('../utils/scheduleWriteLock')
const { lockStudentActor } = require('./studentWriteAccess')
const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const STUDENT_STATUS = require('../constants/studentStatus')
const { currentSchoolYear, promotionFor, parsePromotionSelection, MAX_BATCH } = require('./studentGradePromotionRules')
const attributes = ['id','studentNo','name','grade','status','version','lastGradePromotionSchoolYear']
async function previewGradePromotion(now = new Date()) {
  const year = currentSchoolYear(now)
  const [rows,leftCount] = await Promise.all([
    Student.findAll({ attributes, where:{status:STUDENT_STATUS.ACTIVE}, order:[['studentNo','ASC'],['id','ASC']], raw:true }),
    Student.count({where:{status:STUDENT_STATUS.LEFT}})
  ])
  const candidates = rows.map(row=>promotionFor(row,year)).filter(Boolean)
  const excluded=rows.length-candidates.length
  const alreadyPromoted=rows.filter(row=>row.lastGradePromotionSchoolYear===year).length
  return {year,candidates,excluded,alreadyPromoted,otherExcluded:excluded-alreadyPromoted,leftCount,candidateCount:candidates.length,batchLimit:MAX_BATCH,hasUnrecorded:rows.some(row=>row.lastGradePromotionSchoolYear==null&&promotionFor(row,year)!==null)}
}
async function promoteGrades(input, identity, now = new Date()) {
  const year = currentSchoolYear(now)
  const selected = parsePromotionSelection(input?.selected)
  if (!selected || input.year !== String(year)) return {updated:false,reason:'INVALID_SELECTION'}
  return sequelize.transaction(async transaction=>{
    await lockScheduleWrites(sequelize,transaction)
    const actor = await lockStudentActor(User,transaction,identity)
    if (!isEffectiveAdmin(actor)) return {updated:false,reason:'FORBIDDEN'}
    const rows = await Student.findAll({ attributes, where:{id:[...selected.keys()]}, order:[['id','ASC']], transaction,lock:transaction.LOCK.UPDATE })
    if (rows.length!==selected.size) return {updated:false,reason:'STALE_PREVIEW'}
    const prepared = rows.map(student=>({student,candidate:promotionFor(student,year)}))
    if (prepared.some(({student,candidate})=>!candidate || selected.get(student.id)!==student.version)) return {updated:false,reason:'STALE_PREVIEW'}
    const batchId = randomUUID()
    for (const {student,candidate} of prepared) {
      const before = {grade:student.grade,version:student.version,lastGradePromotionSchoolYear:student.lastGradePromotionSchoolYear??null}
      const after = {grade:candidate.nextGrade,version:student.version+1,lastGradePromotionSchoolYear:year}
      await student.update(after,{transaction})
      await AuditLog.create({actorId:actor.id,entityType:'Student',entityId:student.id,action:'grade_promotion',before,after:{...after,batchId},reason:`${year} 學年度批次升級`},{transaction})
    }
    return {updated:true,count:prepared.length,batchId,year}
  })
}
module.exports = {previewGradePromotion,promoteGrades}
