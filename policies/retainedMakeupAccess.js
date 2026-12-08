// Makeup-only personal access requires verified evidence, regardless of student status.
// Use the same source, target roster and attempt evidence as makeup attendance writes.
const { validSession,hasSessionPersonalAccess }=require('./sessionAccess')
const { isStandaloneMakeup }=require('../utils/sessionKind')
const { isMakeupSource }=require('../services/makeupEligibility')
const { loadSessionEnrollments }=require('../services/sessionEnrollmentGrantRules')
const { resolveSessionRoster,loadSessionMakeups }=require('../services/sessionRosterRules')
const { readCompensation }=require('../services/absenceCompensationRules')
const { validEvidence,attemptData }=require('../services/makeupAttemptRules')
async function retainedMakeupPair(models,Op,scope,lesson,expectedTarget,now) {
  const {Calendar,Course,Attend,MakeupAttempt}=models
  if(!Number.isSafeInteger(lesson.id)||!Number.isSafeInteger(lesson.AttendId)||!expectedTarget||lesson.TargetCalendarId!==expectedTarget.id)return null
  const target=await Calendar.findByPk(expectedTarget.id,{raw:true})
  if(!target||target.version!==expectedTarget.version||target.CourseId!==expectedTarget.CourseId||!hasSessionPersonalAccess(scope,target,now))return null
  const targetCourse=await Course.findByPk(target.CourseId,{attributes:['id','isActive'],raw:true})
  if(Number(targetCourse?.isActive)!==1)return null
  const source=await Attend.findByPk(lesson.AttendId,{raw:true})
  if(!source||source.id!==lesson.AttendId||source.StudentId!==lesson.Attend?.StudentId||!isMakeupSource({...lesson,Attend:source}))return null
  const original=await Calendar.findByPk(source.CalendarId,{raw:true})
  if(!validSession(original)||isStandaloneMakeup(original)||!['scheduled','completed'].includes(original.status)||original.endAt>target.startAt||original.endAt>now)return null
  const originalCourse=await Course.findByPk(original.CourseId,{attributes:['id','isActive'],raw:true})
  if(Number(originalCourse?.isActive)!==1)return null
  const originalRows=await loadSessionEnrollments(models,Op,original,{studentId:source.StudentId})
  if(!resolveSessionRoster({enrollments:originalRows,attends:[source],startAt:original.startAt}).entries[0]?.canMarkFormal)return null
  const compensation=await readCompensation(models,source,undefined,{makeup:lesson})
  if(compensation.creditReserved)return null
  const targetRows=await loadSessionEnrollments(models,Op,target,{studentId:source.StudentId})
  const targetAttends=await Attend.findAll({raw:true,where:{CalendarId:target.id,StudentId:source.StudentId}})
  const makeups=await loadSessionMakeups(models,target.id,Op)
  if(makeups.some(m=>!m.Attend?.StudentId))return null
  const roster=resolveSessionRoster({enrollments:targetRows,attends:targetAttends,makeups:makeups.filter(m=>m.Attend.StudentId===source.StudentId),startAt:target.startAt})
  const entry=roster.entries[0], current=entry?.makeups[0]
  if(roster.entries.length!==1||entry.needsReview||current?.id!==lesson.id||current.version!==lesson.version||current.state!=='scheduled')return null
  const attempts=await MakeupAttempt.findAll({where:{MakeupLessonId:lesson.id,activeMarker:1},raw:true})
  if(attempts.length>1||!validEvidence(lesson,attempts[0]??attemptData(lesson,source,target,'legacy_current'),source,target))return null
  return {StudentId:source.StudentId,CourseId:target.CourseId,calendarId:target.id,access:'session',retainedMakeup:true,startAt:target.startAt,endAt:target.endAt}
}
module.exports={retainedMakeupPair}
