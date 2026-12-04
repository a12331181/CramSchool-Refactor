const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const { validDate, validId, effectivePolicy } = require('../utils/workPolicy')
const { displayDay, validIntervals } = require('../utils/shiftPlan')
const { formatTaipeiDateTime, parseTaipeiDateTime, getTaipeiMonthRange } = require('../utils/date')
const { SCHEDULED, COMPLETED } = require('../constants/courseSessionStatus')
const { LABELS } = require('../constants/workPolicy')
const addCalendarDays=(day,n)=>new Date(Date.parse(`${day}T00:00:00Z`)+n*86400000).toISOString().slice(0,10)
function createHrScheduleService({ Teacher, TeacherShift, TeacherWorkPolicy, Calendar, Course, Op }) {
  async function list(viewer, { month, view = 'week', day, teacherId = null }) {
    const range = typeof month === 'string' && /^(?:20\d\d|21\d\d)-(0[1-9]|1[0-2])$/.test(month) && getTaipeiMonthRange(month)
    const window = range && {start:range.monthStart,end:addCalendarDays(range.nextMonthStart,-1)}
    if (!isEffectiveAdmin(viewer) || !window || !['week','month','list'].includes(view) || !validDate(day) || !day.startsWith(`${month}-`) || (teacherId !== null && !validId(teacherId))) return null
    // Week includes adjacent-month days; month/list only include the selected month.
    const start = view === 'week' ? addCalendarDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay()+6)%7)) : window.start
    const end = view === 'week' ? addCalendarDays(start,6) : window.end
    const teachers = await Teacher.findAll({ attributes: ['id','name','status'], order: [['id','ASC']], raw: true })
    if (teacherId !== null && !teachers.some(t => t.id === teacherId)) return null
    const selected = teacherId === null ? teachers : teachers.filter(t=>t.id===teacherId)
    const ids = selected.map(t=>t.id), names = new Map(selected.map(t=>[t.id,t.name]))
    const dates = new Map()
    for (let d=start; d<=end; d=addCalendarDays(d,1)) dates.set(d,{day:d, label:d.slice(5), entries:[]})
    if (ids.length) {
      const [shifts, policies, sessions] = await Promise.all([
        TeacherShift.findAll({where:{TeacherId:ids,workDate:{[Op.between]:[start,end]}},raw:true,order:[['workDate','ASC'],['TeacherId','ASC']]}),
        TeacherWorkPolicy.findAll({where:{TeacherId:ids,effectiveOn:{[Op.lte]:end}},attributes:['id','TeacherId','effectiveOn','mode'],raw:true}),
        Calendar.findAll({where:{TeacherId:ids,status:[SCHEDULED,COMPLETED],startAt:{[Op.lt]:parseTaipeiDateTime(`${addCalendarDays(end,1)}T00:00`)},endAt:{[Op.gt]:parseTaipeiDateTime(`${start}T00:00`)}},attributes:['id','TeacherId','CourseId','startAt','endAt','status'],include:[{model:Course,attributes:['name'],required:false}],raw:true,order:[['startAt','ASC'],['id','ASC']]})
      ])
      const policyByTeacher = new Map(ids.map(id=>[id,[]]))
      for(const p of policies) policyByTeacher.get(p.TeacherId)?.push(p)
      for(const s of shifts) {
        const valid=validIntervals(s.segments)
        const policy=effectivePolicy(policyByTeacher.get(s.TeacherId)??[],s.workDate), mismatch=policy?.id!==s.TeacherWorkPolicyId
        if (valid && !s.segments.length && !mismatch) continue
        dates.get(s.workDate)?.entries.push({name:names.get(s.TeacherId),time:valid?displayDay(s.segments)||'無預定班次':'班次資料待核對',kind:'工作班次',shift:true,detail:!valid?'班次格式異常':mismatch?'制度已異動，待核對':LABELS[policy?.mode]??'制度待核對',href:`/admin/teachers/${s.TeacherId}/work-shifts?month=${s.workDate.slice(0,7)}`})
      }
      for(const s of sessions) {
        const startText=formatTaipeiDateTime(new Date(s.startAt)), endText=formatTaipeiDateTime(new Date(s.endAt))
        if(!startText||!endText) continue
        // A cross-boundary session is shown once, on the first visible date, with full timestamps.
        const d=startText.slice(0,10)<start?start:startText.slice(0,10)
        dates.get(d)?.entries.push({name:names.get(s.TeacherId),time:startText.slice(0,10)===endText.slice(0,10)?`${startText.slice(11)}–${endText.slice(11)}`:`${startText}–${endText}`,kind:'授課',detail:`${s['Course.name']??'課程待核對'} · ${s.status===COMPLETED?'已完成':'已排定'}`,href:validId(s.CourseId)?`/admin/courses/${s.CourseId}/calendar?month=${d.slice(0,7)}`:'/cramschool/timetable'})
      }
    }
    const rows=[...dates.values()]
    const blanks=view==='month'?Array.from({length:(new Date(`${start}T00:00:00Z`).getUTCDay()+6)%7},()=>({blank:true})):[]
    return {teachers:teachers.map(t=>({...t,selected:t.id===teacherId})),rows,grid:[...blanks,...rows],start,end,week:view==='week',calendar:view!=='list',monthView:view==='month',listView:view==='list'}
  }
  return {list}
}
function hrScheduleService(){return createHrScheduleService({...require('../models'),Op:require('sequelize').Op})}
module.exports={createHrScheduleService,hrScheduleService}
