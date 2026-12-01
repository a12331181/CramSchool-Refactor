const { overlapWhere, overlaps } = require('./scheduleInterval')
const { getTaipeiDate, parseTaipeiDateTime } = require('./date')
const { effectivePolicy } = require('./workPolicy')
const { addDays, validIntervals } = require('./shiftPlan')
const DAY_MS=86400000
function splitSlot(slot){
  const parts=[]
  for(let cursor=slot.startAt;cursor<slot.endAt;){
    const day=getTaipeiDate(cursor), midnight=parseTaipeiDateTime(`${day}T00:00`), end=new Date(Math.min(slot.endAt.getTime(),midnight.getTime()+DAY_MS))
    parts.push({day,start:(cursor-midnight)/60000,end:(end-midnight)/60000});cursor=end
  }
  return parts
}
function scheduleWarnings(slots, leaves, policies, shifts){
  const blocked=[], warnings=[]
  for(const slot of slots){
    const date=getTaipeiDate(slot.startAt), active=leaves.filter(l=>overlaps(slot,l))
    if(active.some(l=>l.status==='approved')){blocked.push(date);continue}
    for(const l of active.filter(l=>l.status==='pending')) warnings.push({date,code:'PENDING_LEAVE',evidence:[l.id,l.version,l.startAt.toISOString(),l.endAt.toISOString()]})
    for(const part of splitSlot(slot)){
      const policy=effectivePolicy(policies,part.day), shift=shifts.find(s=>s.workDate===part.day)
      if(!policy){warnings.push({date:part.day,code:'POLICY_UNKNOWN',evidence:[]});continue}
      if(policy.mode==='teaching_only')continue
      const evidence=[policy.id,shift?.id??null,shift?.version??null]
      if(!shift||shift.TeacherWorkPolicyId!==policy.id||!validIntervals(shift.segments)){warnings.push({date:part.day,code:'SHIFT_UNKNOWN',evidence});continue}
      let covered=part.start
      for(const s of shift.segments){if(s.start<=covered&&s.end>covered)covered=s.end;if(covered>=part.end)break}
      if(covered<part.end)warnings.push({date:part.day,code:'OUTSIDE_SHIFT',evidence})
      if(shift.segments.some(s=>s.breaks.some(b=>b.start<part.end&&b.end>part.start)))warnings.push({date:part.day,code:'PLANNED_BREAK',evidence})
    }
  }
  return {blocked:[...new Set(blocked)].sort(),warnings}
}
async function loadScheduleWarnings({TeacherLeaveRequest,TeacherWorkPolicy,TeacherShift,Op},teacherId,slots,transaction){
  const startAt=new Date(Math.min(...slots.map(s=>+s.startAt))),endAt=new Date(Math.max(...slots.map(s=>+s.endAt)))
  const range={startAt,endAt}, dayStart=getTaipeiDate(startAt), dayEnd=getTaipeiDate(new Date(+endAt-1))
  const leaves=await TeacherLeaveRequest.findAll({where:{TeacherId:teacherId,status:{[Op.in]:['pending','approved']},...overlapWhere(Op,range)},attributes:['id','version','status','startAt','endAt'],order:[['id','ASC']],raw:true,transaction})
  const policies=await TeacherWorkPolicy.findAll({where:{TeacherId:teacherId,effectiveOn:{[Op.lte]:dayEnd}},order:[['effectiveOn','ASC']],raw:true,transaction})
  const shifts=await TeacherShift.findAll({where:{TeacherId:teacherId,workDate:{[Op.between]:[dayStart,dayEnd]}},order:[['workDate','ASC']],raw:true,transaction})
  return scheduleWarnings(slots,leaves,policies,shifts)
}
const WARNING_LABELS={PENDING_LEAVE:'教師有待審核請假',POLICY_UNKNOWN:'教師工作制度尚未設定',SHIFT_UNKNOWN:'尚無有效工作班表',OUTSIDE_SHIFT:'授課超出預定工作班次',PLANNED_BREAK:'與預定休息重疊'}
module.exports={splitSlot,scheduleWarnings,loadScheduleWarnings,WARNING_LABELS}
