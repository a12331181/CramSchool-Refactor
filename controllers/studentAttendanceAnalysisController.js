const { getTaipeiDate,getTaipeiMonthRange }=require('../utils/date')
const { readPositiveId }=require('../utils/formNumbers')
const { sendPageError }=require('../utils/pageError')
const { analysisService, periodRange }=require('../services/studentAttendanceAnalysisService')
const { DEFAULT_ALERTS }=require('../services/studentAttendanceAnalysisRules')
const { attendanceCsv }=require('../utils/attendanceCsv')
const { isEffectiveAdmin }=require('../utils/accountLifecycle')
const base='/cramschool/student-attendance-analysis'
const rateKeys=['absenceRate','learningRate','compensationRate','completenessRate','presentRate','excusedRate','unexcusedRate']
const display=s=>({...s,barWidth:s.absenceRate??0,...Object.fromEntries(rateKeys.map(k=>[k,s[k]==null?'—':s[k].toFixed(1)+'%']))})
function readQuery(query, today=getTaipeiDate()) {
  const month=query.month??today.slice(0,7)
  if(!getTaipeiMonthRange(month))return {error:'月份格式錯誤'}
  const format=query.format??'html'
  if(!['html','csv','print'].includes(format))return {error:'匯出格式錯誤'}
  const start=query.start||undefined,end=query.end||undefined
  if(!periodRange(month,start,end))return {error:'日期區間錯誤或超過366天'}
  const settings={...DEFAULT_ALERTS}
  for(const [k,max] of [['threshold',100],['minimum',1000],['streak',1000]]){
    if(query[k]===undefined)continue
    const n=readPositiveId(query[k]);if(!Number.isSafeInteger(n)||n>max)return {error:'提醒門檻錯誤'};settings[k]=n
  }
  const filters={}
  for(const key of ['studentId','courseId']){
    if(query[key]===undefined||query[key]==='')continue
    const id=readPositiveId(query[key]);if(!Number.isSafeInteger(id)||id<=0)return {error:'篩選格式錯誤'};filters[key]=id
  }
  const tab=query.tab??'student',risk=query.risk??'0'
  if(!['student','course'].includes(tab)||!['0','1'].includes(risk))return {error:'統計篩選格式錯誤'}
  return {month,format,start,end,settings,filters,tab,riskOnly:risk==='1'}
}
function reportUrl(q, overrides={}) {
  const params={month:q.month,...q.filters,...q.settings,...(q.start&&{start:q.start,end:q.end}),tab:q.tab,...(q.riskOnly&&{risk:'1'}),...overrides}
  return base+'?'+new URLSearchParams(Object.entries(params).filter(([,v])=>v!==undefined&&v!==null&&v!==''))
}
function createReport({getModels=()=>require('../models'),getService=analysisService,pageError=sendPageError}={}) {
return async function report(req,res){
  if(!isEffectiveAdmin(req.user))return pageError(res,404)
  res.set('Cache-Control','no-store')
  const q=readQuery(req.query)
  if(q.error)return pageError(res,400,q.error)
  // Compatibility only: old bookmarks resolve to the normal dashboard.
  if(q.format==='print')return res.redirect(reportUrl(q))
  const {month,start,end,settings,filters,tab,riskOnly}=q
  const models=getModels()
  const [students,courses,data]=await Promise.all([models.Student.findAll({attributes:['id','name','studentNo'],raw:true,order:[['name','ASC'],['id','ASC']]}),models.Course.findAll({attributes:['id','name','courseNo'],raw:true,order:[['name','ASC'],['id','ASC']]}),getService().report(month,{...filters,start,end,settings})])
  if((filters.studentId&&!students.some(s=>s.id===filters.studentId))||(filters.courseId&&!courses.some(c=>c.id===filters.courseId)))return pageError(res,404)
  if(q.format==='csv'){
    res.attachment(`student-attendance-${month}.csv`);res.set('Content-Type','text/csv; charset=utf-8')
    return res.send(attendanceCsv(data,{...filters,...settings,tab,riskOnly}))
  }
  const studentNos=new Map(students.map(s=>[s.id,s.studentNo])),courseNos=new Map(courses.map(c=>[c.id,c.courseNo]))
  const courseTab=tab==='course'
  const groups=(courseTab?data.courseTotals:data.studentTotals).filter(s=>!riskOnly||s.risk).map((s,i)=>({...display(s),serial:i+1,referenceNo:(courseTab?courseNos:studentNos).get(s.id)??`#${s.id}`,sampleInsufficient:s.known<settings.minimum,emptySample:s.known===0,drillUrl:reportUrl(q,courseTab?{courseId:s.id,studentId:undefined,risk:undefined}:{studentId:s.id,risk:undefined})}))
  const totals=display(data.totals)
  const distribution=[['出席','present','presentRate','present'],['請假','excused','excusedRate','excused'],['曠課','unexcused','unexcusedRate','unexcused']].map(([label,count,rate,tone])=>({label,count:data.totals[count],rate:totals[rate],width:data.totals[rate]??0,tone}))
  return res.render('school/student-attendance-analysis',{
    workspaceTitle:'學生出缺勤分析',activeNav:'student-analysis',csvUrl:reportUrl(q,{format:'csv'}),month,...filters,students,courses,
    periodStart:data.periodStart,periodEnd:data.periodEnd,crossMonth:data.crossMonth,totals,riskCount:data.riskCount,pending:data.pending,distribution,
    alerts:data.alerts.map(a=>({...display(a),studentNo:studentNos.get(a.studentId)??`#${a.studentId}`,drillUrl:reportUrl(q,{studentId:a.studentId,courseId:a.courseId,risk:undefined})})),alertCount:data.alerts.length,
    trend:data.trend.map(display),settings,start,end,advanced:Boolean(start||Object.keys(settings).some(k=>settings[k]!==DEFAULT_ALERTS[k])),tab,courseTab,riskOnly,groups,groupCount:groups.length,
    studentTabUrl:reportUrl(q,{tab:'student'}),courseTabUrl:reportUrl(q,{tab:'course'}),riskToggleUrl:reportUrl(q,{risk:riskOnly?undefined:'1'})
  })
}
}
const report=createReport()
module.exports={report,display,readQuery,reportUrl,createReport}
