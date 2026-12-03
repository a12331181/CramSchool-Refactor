const test=require('node:test'),assert=require('node:assert/strict')
const {buildDashboard}=require('../services/attendanceDashboard')
const {attendanceAlerts}=require('../services/studentAttendanceAnalysisRules')
const {attendanceCsv}=require('../utils/attendanceCsv')
const {readQuery,reportUrl,createReport}=require('../controllers/studentAttendanceAnalysisController')
const period={month:'2026-12',periodStart:'2026-12-01',periodEnd:'2026-12-31'}
const row=(studentId,courseId,status,day='2026-12-02',calendarId=1)=>({studentId,courseId,studentName:`學生${studentId}`,courseName:`班級${courseId}`,known:status!=='review'&&status!=='unknown',eligible:status!=='unknown',absent:['absent','excused'].includes(status),status,day,calendarId,attendId:987654321,attempts:[{id:123456789}],originalStatus:'PRIVATE_RAW_EVIDENCE'})
function sample(){const rows=[row(1,1,'absent'),row(1,1,'absent','2026-12-03',2),row(1,2,'absent'),row(1,2,'absent','2026-12-03',2),...Array.from({length:6},(_,i)=>row(2,1,'present','2026-12-04',i+1)),row(2,1,'review'),row(3,1,'unknown')];return buildDashboard(rows,attendanceAlerts(rows),period)}
test('dashboard keeps weighted rates, counts distinct students and separates unknown eligibility',()=>{
 const data=sample();assert.equal(data.riskCount,1);assert.equal(data.alerts.length,2);assert.equal(data.totals.absenceRate,40);assert.equal(data.pending,2);assert.equal(data.totals.review,1);assert.equal(data.totals.unknown,1);assert.equal(data.totals.completenessRate,100*10/11);assert.equal(data.studentTotals[0].id,1);assert.equal(data.studentTotals[0].risk,true);assert.equal(data.trend.length,0);assert.ok(!('rows' in data));assert.doesNotMatch(JSON.stringify(data),/PRIVATE_RAW_EVIDENCE|987654321|123456789/)
})
test('cross-month trailing risk can exist without period rows, with null denominator',()=>{
 const history=[row(9,7,'absent','2026-11-29'),row(9,7,'absent','2026-11-30',2)];const data=buildDashboard([],attendanceAlerts([],{history}),period);assert.equal(data.riskCount,1);assert.equal(data.studentTotals[0].id,9);assert.equal(data.studentTotals[0].absenceRate,null);assert.equal(data.courseTotals[0].known,0)
 const cross=buildDashboard([history[0],row(9,7,'present')],[],{...period,periodStart:'2026-11-01'});assert.deepEqual(cross.trend.map(t=>[t.name,t.absenceRate]),[['2026-11',100],['2026-12',0]])
})
test('CSV follows selected aggregate tab and risk filter, no raw evidence sections',()=>{
 const data=sample(),csv=attendanceCsv(data,{tab:'student',riskOnly:true});assert.match(csv,/學生1/);assert.doesNotMatch(csv,/學生2|學生3|原始點名ID|補課嘗試ID|PRIVATE_RAW_EVIDENCE|987654321/);assert.match(csv,/查詢合計/);assert.match(attendanceCsv(data,{tab:'course'}),/班級2/);assert.doesNotMatch(attendanceCsv(data,{tab:'course'}),/學生1/)
})
test('validated report links retain period and settings, reject malformed query',()=>{
 const q=readQuery({month:'2026-12',studentId:'1',courseId:'2',start:'2026-11-01',end:'2026-12-02',threshold:'25',minimum:'6',streak:'3',tab:'course',risk:'1',format:'print'});assert.ok(!q.error)
 const url=new URL(reportUrl(q,{tab:'student',risk:undefined}),'http://localhost');assert.equal(url.searchParams.get('start'),'2026-11-01');assert.equal(url.searchParams.get('threshold'),'25');assert.equal(url.searchParams.get('courseId'),'2');assert.equal(url.searchParams.get('tab'),'student');assert.equal(url.searchParams.has('format'),false);assert.equal(url.searchParams.has('risk'),false)
 for(const bad of [{tab:'raw'},{risk:'true'},{start:'2026-12-01'},{threshold:'0'},{studentId:['1','2']},{month:'2026-13'},{format:'pdf'}])assert.ok(readQuery({month:'2026-12',...bad}).error)
})
test('controller gates all output, legacy print redirects without accessing data; dashboard and CSV receive aggregate data',async()=>{
 const data=sample();let calls=0;const report=createReport({getModels:()=>{calls++;return {Student:{findAll:async()=>[1,2,3].map(id=>({id,name:`學生${id}`,studentNo:`S${id}`}))},Course:{findAll:async()=>[1,2].map(id=>({id,name:`班級${id}`,courseNo:`C${id}`}))}}},getService:()=>({report:async()=>data}),pageError:(res,status)=>{res.error=status}})
 const run=async(user,query)=>{const res={set(){},attachment(){},redirect(v){this.redirected=v},render(view,context){this.view=view;this.context=context},send(v){this.body=v}};await report({user,query:{month:'2026-12',...query}},res);return res}
 const admin={isActive:1,isAdmin:1};for(const format of ['html','csv','print'])assert.equal((await run({isActive:1,isAdmin:0},{format})).error,404);assert.equal(calls,0)
 const legacy=await run(admin,{format:'print',threshold:'25'});assert.match(legacy.redirected,/threshold=25/);assert.doesNotMatch(legacy.redirected,/format=/);assert.equal(calls,0)
 const result=await run(admin,{risk:'1'});assert.equal(result.context.groups.length,1);assert.equal(result.context.groups[0].serial,1);assert.equal(result.context.groups[0].referenceNo,'S1');assert.equal(result.context.riskCount,1);assert.ok(!('rows'in result.context));assert.ok(!('printUrl'in result.context));assert.match(result.context.csvUrl,/risk=1/)
 const csv=await run(admin,{format:'csv',tab:'course',risk:'1'});assert.match(csv.body,/班級1/);assert.doesNotMatch(csv.body,/PRIVATE_RAW_EVIDENCE/)
})
test('templates use shared workspace controls, no print or raw detail, and keep calendar navigation context',()=>{
 const fs=require('node:fs'),dashboard=fs.readFileSync('views/school/student-attendance-analysis.handlebars','utf8'),calendar=fs.readFileSync('views/courses/calendar.handlebars','utf8');assert.doesNotMatch(dashboard,/printUrl|printView|原始課堂明細|A4|PDF|{{#each rows}}/);assert.match(dashboard,/studentTabUrl/);assert.match(dashboard,/courseTabUrl/);assert.match(dashboard,/{{#if crossMonth}}/);assert.match(calendar,/workspaceNav.root.href/);assert.doesNotMatch(calendar,/回課程列表/);assert.match(calendar,/pagination/)
})
