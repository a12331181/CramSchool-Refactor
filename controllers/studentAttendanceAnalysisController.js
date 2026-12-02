const { getTaipeiDate,getTaipeiMonthRange }=require('../utils/date')
const { readPositiveId }=require('../utils/formNumbers')
const { sendPageError }=require('../utils/pageError')
const { analysisService, periodRange }=require('../services/studentAttendanceAnalysisService')
const { groupSummary, DEFAULT_ALERTS }=require('../services/studentAttendanceAnalysisRules')
const { attendanceCsv }=require('../utils/attendanceCsv')
const rateKeys=['absenceRate','learningRate','compensationRate','completenessRate','presentRate','excusedRate','unexcusedRate']
const display=s=>({...s,...Object.fromEntries(rateKeys.map(k=>[k,s[k]==null?'—':s[k].toFixed(1)+'%']))})
async function report(req,res){
  if(!require('../utils/accountLifecycle').isEffectiveAdmin(req.user))return sendPageError(res,404)
  res.set('Cache-Control','no-store')
  const month=req.query.month??getTaipeiDate().slice(0,7)
  if(!getTaipeiMonthRange(month))return sendPageError(res,400,'月份格式錯誤')
  const format=req.query.format??'html';if(!['html','csv','print'].includes(format))return sendPageError(res,400,'匯出格式錯誤')
  const start=req.query.start||undefined,end=req.query.end||undefined
  if(!periodRange(month,start,end))return sendPageError(res,400,'日期區間錯誤或超過366天')
  const settings={...DEFAULT_ALERTS};for(const [k,max] of [['threshold',100],['minimum',1000],['streak',1000]]){if(req.query[k]===undefined)continue;const n=readPositiveId(req.query[k]);if(!Number.isSafeInteger(n)||n>max)return sendPageError(res,400,'提醒門檻錯誤');settings[k]=n}
  const filters={};for(const key of ['studentId','courseId']){if(req.query[key]===undefined||req.query[key]==='')continue;const id=readPositiveId(req.query[key]);if(!Number.isSafeInteger(id)||id<=0)return sendPageError(res,400,'篩選格式錯誤');filters[key]=id}
  const models=require('../models')
  const [students,courses,data]=await Promise.all([models.Student.findAll({attributes:['id','name','studentNo'],raw:true,order:[['name','ASC']]}),models.Course.findAll({attributes:['id','name','courseNo'],raw:true,order:[['name','ASC']]}),analysisService().report(month,{...filters,start,end,settings})])
  if((filters.studentId&&!students.some(s=>s.id===filters.studentId))||(filters.courseId&&!courses.some(c=>c.id===filters.courseId)))return sendPageError(res,404)
  if(format==='csv'){res.set('Content-Type','text/csv; charset=utf-8');res.attachment(`student-attendance-${month}.csv`);res.set('Content-Type','text/csv; charset=utf-8');return res.send(attendanceCsv(data,{...filters,...settings}))}
  const exportLink=f=>'/cramschool/student-attendance-analysis?'+new URLSearchParams({month,...filters,...settings,...(start&&{start,end}),format:f})
  return res.render('school/student-attendance-analysis',{workspaceTitle:'學生出缺勤分析',activeNav:'student-analysis',csvUrl:exportLink('csv'),printUrl:exportLink('print'),htmlUrl:exportLink('html'),printView:format==='print',month,...filters,students,courses,...data,totals:display(data.totals),alerts:data.alerts.map(display),trend:data.trend.map(display),settings,start,end,courseTotals:groupSummary(data.rows,'courseId','courseName').map(display),studentTotals:groupSummary(data.rows,'studentId','studentName').map(display)})
}
module.exports={report,display}
