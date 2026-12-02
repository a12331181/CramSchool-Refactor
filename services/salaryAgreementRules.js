const {int,id}=require('./expenseRules')
const {isTaipeiDateKey}=require('../utils/date')
const {readReason}=require('../utils/accountLifecycle')
const KINDS=['monthly','lesson','teaching_hour','revenue_share','lecturer','work_hour']
function fields(body){
 const teacherId=id(body.TeacherId),courseId=body.CourseId===''||body.CourseId==null?null:id(body.CourseId),kind=body.kind,reason=readReason(body.reason),rate=int(body.rate,kind==='revenue_share'?10000:10000000)
 if(!Number.isInteger(teacherId)||Number.isNaN(courseId)||!KINDS.includes(kind)||!reason||!Number.isInteger(rate)||!isTaipeiDateKey(body.effectiveOn)||!['0','1'].includes(String(body.isActive)))return null
 if(courseId!==null&&kind==='work_hour'||courseId!==null&&kind==='monthly'&&rate!==0)return null
 const scope=courseId!==null?`course:${courseId}`:kind==='monthly'?'monthly':kind==='work_hour'?'work':'teaching'
 return {TeacherId:teacherId,CourseId:courseId,scope,kind,rate,effectiveOn:body.effectiveOn,isActive:String(body.isActive)==='1',reason}
}
function latest(rows,scope,date){return rows.filter(r=>r.scope===scope&&r.effectiveOn<=date).sort((a,b)=>b.effectiveOn.localeCompare(a.effectiveOn))[0]??null}
function active(r){return r&&(r.isActive===true||r.isActive===1)?r:null}
function teachingRate(rows,courseId,date){return active(latest(rows,`course:${courseId}`,date))??active(latest(rows,'teaching',date))}
module.exports={KINDS,fields,latest,active,teachingRate}
