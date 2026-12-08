const test=require('node:test'),assert=require('node:assert/strict')
const {summarize,buildRows}=require('../services/studentAttendanceAnalysisRules')
test('separate four rates and undefined denominators',()=>{const rows=[{known:true,status:'present'},{known:true,status:'excused',absent:true,makeupComplete:true,closed:true},{known:true,status:'absent',absent:true,closed:true},{known:false,eligible:true}];const s=summarize(rows);assert.equal(s.absenceRate,200/3);assert.equal(s.learningRate,200/3);assert.equal(s.compensationRate,100);assert.equal(s.completenessRate,75);assert.equal(summarize([]).absenceRate,null)})
test('original absence retained, cancelled and standalone excluded, unmarked unknown',()=>{const startAt=new Date('2026-12-01T00:00Z'),endAt=new Date('2026-12-01T01:00Z');const s={id:1,CourseId:2,TeacherId:3,startAt,endAt,status:'completed',sessionKind:'regular'};const e={id:4,StudentId:5,CourseId:2,status:'active',startsOn:'2026-11-01'};const rows=buildRows({now:new Date('2026-12-03T00:00Z'),sessions:[s,{...s,id:2,status:'cancelled'},{...s,id:3,sessionKind:'standalone_makeup'},{...s,id:4}],enrollments:[e],grants:[],attendance:[{id:6,CalendarId:1,StudentId:5,EnrollmentId:4,status:'excused'}],makeups:[{AttendId:6,state:'closed'}],attempts:[],targets:[],reviews:[],credits:[]});assert.equal(rows.length,2);assert.equal(rows[0].status,'excused');assert.equal(rows[0].closed,true);assert.equal(rows[1].status,'unmarked')})
test('weighted aggregation uses pooled sessions, not averages',()=>{const {groupSummary}=require('../services/studentAttendanceAnalysisRules');const rows=[{courseId:1,known:true,absent:true},...Array.from({length:9},()=>({courseId:2,known:true,status:'present'}))];assert.equal(summarize(rows).absenceRate,10);assert.deepEqual(groupSummary(rows,'courseId','courseName').map(r=>r.absenceRate),[100,0])})
test('20 percent inclusive and unknown or excused interrupts unexcused streak',()=>{const {attendanceAlerts}=require('../services/studentAttendanceAnalysisRules');const mk=(status,i)=>({studentId:1,courseId:2,calendarId:i,day:'2026-12-01',known:status!=='review',status,absent:['absent','excused'].includes(status)});assert.equal(attendanceAlerts(['absent','present','present','present','present'].map(mk))[0].high,true);assert.equal(attendanceAlerts(['absent','review','absent'].map(mk)).length,0);assert.equal(attendanceAlerts(['absent','absent'].map(mk))[0].consecutive,true)})

test('unknown eligibility excluded from completeness, pending known eligibility included',()=>{const s=summarize([{known:true,eligible:true,status:'present'},{known:false,eligible:true},{known:false,eligible:false}]);assert.equal(s.expected,2);assert.equal(s.unknown,1);assert.equal(s.completenessRate,50)})
test('streak is latest, spans history, and minimum five confirmed sessions',()=>{const {attendanceAlerts}=require('../services/studentAttendanceAnalysisRules');const row=(status,day,id)=>({studentId:1,courseId:2,calendarId:id,day,known:true,status,absent:status==='absent'});const prev=row('absent','2026-11-30',1),current=row('absent','2026-12-01',2);assert.equal(attendanceAlerts([current]).length,0);assert.equal(attendanceAlerts([current],{history:[prev,current]})[0].consecutive,true);assert.equal(attendanceAlerts([current,row('present','2026-12-02',3)],{history:[prev,current,row('present','2026-12-02',3)]}).length,0)})

test('cross-month successful makeup counts once; failed makeup or missing proof never counts',()=>{
  const session={id:1,CourseId:2,TeacherId:3,startAt:new Date('2026-11-30T00:00Z'),endAt:new Date('2026-11-30T01:00Z'),status:'completed',sessionKind:'regular',version:1}
  const target={id:9,CourseId:8,TeacherId:3,startAt:new Date('2026-12-02T00:00Z'),endAt:new Date('2026-12-02T01:00Z'),status:'completed',version:1}
  const attend={id:6,CalendarId:1,StudentId:5,EnrollmentId:4,status:'excused',version:0}
  const lesson={id:7,AttendId:6,TargetCalendarId:9,state:'completed',version:1}
  const attempt={id:10,MakeupLessonId:7,CalendarId:9,StudentId:5,assignmentVersion:0,resolutionVersion:1,attendVersion:0,calendarVersion:1,state:'completed',activeMarker:1,attendanceStatus:'present',recordedBy:3,recordedAt:target.endAt,version:1}
  const input={now:new Date('2026-12-03T00:00Z'),sessions:[session],enrollments:[{id:4,StudentId:5,CourseId:2,status:'active',startsOn:'2026-11-01'}],grants:[],attendance:[attend],makeups:[lesson],attempts:[attempt],targets:[target],reviews:[],credits:[]}
  const row=buildRows(input)[0];assert.equal(row.status,'excused');assert.equal(row.makeupComplete,true);assert.equal(row.day,'2026-11-30');assert.equal(summarize([row]).absenceRate,100);assert.equal(summarize([row]).learningRate,100)
  assert.equal(buildRows({...input,attempts:[]})[0].makeupComplete,false)
  const missed=buildRows({...input,makeups:[{...lesson,state:'pending',TargetCalendarId:null}],attempts:[{...attempt,state:'missed',activeMarker:null,attendanceStatus:'absent'}]})[0];assert.equal(missed.makeupComplete,false);assert.equal(missed.closed,false)
  const draft={ActiveLeaveAttendId:6,kind:'leave_credit',billStatus:'draft',sourceSnapshot:{attendId:6,calendarId:1}}, review={id:11,AttendId:6,decision:'approved',attendVersion:0}
  const creditInput={...input,makeups:[{...lesson,state:'closed',TargetCalendarId:null}],attempts:[],reviews:[review],credits:[draft]}
  assert.equal(buildRows(creditInput)[0].closed,false)
  const issued=buildRows({...creditInput,credits:[{...draft,billStatus:'issued'}]})[0];assert.equal(issued.closed,true);assert.equal(issued.makeupComplete,false);assert.equal(summarize([issued]).learningRate,0)
})
test('period range is inclusive by Taipei day, bounded and validates dates',()=>{const {periodRange}=require('../services/studentAttendanceAnalysisService');const r=periodRange('2026-12','2026-11-30','2026-12-02');assert.equal(r.startAt.toISOString(),'2026-11-29T16:00:00.000Z');assert.equal(r.end,'2026-12-03');assert.equal(periodRange('2026-12','2026-02-30','2026-03-01'),null);assert.equal(periodRange('2026-12','2024-01-01','2026-12-01'),null)})

test('ended unmarked, invalid evidence and marked awaiting completion are distinct without inflating formal rates',()=>{
  const {buildRows,summarize}=require('../services/studentAttendanceAnalysisRules')
  const now=new Date('2026-12-01T02:00Z')
  const session={CourseId:2,TeacherId:3,startAt:new Date('2026-12-01T00:00Z'),endAt:new Date('2026-12-01T01:00Z'),status:'scheduled',sessionKind:'regular'}
  const enrollment={id:4,StudentId:5,CourseId:2,status:'active',startsOn:'2026-11-01'}
  const record=(CalendarId,status,EnrollmentId=4)=>({id:CalendarId,CalendarId,StudentId:5,EnrollmentId,status})
  const rows=buildRows({now,sessions:[1,2,3,4,5].map(id=>({...session,id,status:id===4?'completed':'scheduled'})),enrollments:[enrollment],grants:[],attendance:[record(1,'unmarked'),record(2,'present',999),record(3,'excused'),record(4,'absent')],makeups:[],attempts:[],targets:[],reviews:[],credits:[]})
  assert.deepEqual(rows.map(r=>r.status),['unmarked','review','excused','absent','unmarked'])
  const totals=summarize(rows)
  assert.equal(totals.pendingMark,2);assert.equal(totals.overdueMark,2);assert.equal(totals.awaitingCompletion,1);assert.equal(totals.review,1);assert.equal(totals.unknown,0);assert.equal(totals.expected,5);assert.equal(totals.known,1);assert.equal(totals.absenceRate,100)
  assert.equal(totals.completenessRate,20)
  const dashboard=require('../services/attendanceDashboard').buildDashboard(rows,[],{month:'2026-12',periodStart:'2026-12-01',periodEnd:'2026-12-31'})
  assert.equal(dashboard.pending,4)
  const csv=require('../utils/attendanceCsv').attendanceCsv(dashboard)
  assert.match(csv,/"資料待核對","資格不明","待點名","逾期待點名\(待點名子集\)","已點名待關課"/)
  assert.match(csv,/"查詢合計","","","1","1","100","0","0","1","1","0","2","2","1"/)
  const source=require('node:fs').readFileSync('views/school/student-attendance-analysis.handlebars','utf8')
  for(const k of ['pendingMark','overdueMark','awaitingCompletion','review','unknown'])assert.ok(source.includes('{{totals.'+k+'}}'))
})
