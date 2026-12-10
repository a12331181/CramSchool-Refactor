// Real express-handlebars rendering of synthetic fixtures only. No DB or HTTP.
// Optional: --out <new-directory> exports the actual full-layout HTML for browser checks.
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { STUDENT_GRADE_OPTIONS } = require('../services/studentProfileRules')
const { SEX_OPTIONS } = require('../constants/profileOptions')
const views = path.resolve(__dirname, '../views')
const admin = {id:1,name:'驗收管理員',isAdmin:true,isActive:true}
const teacher = {id:2,name:'驗收教師',isAdmin:false,isActive:true}
const unsafe = '<script>studentRenderSentinel()</script>'
const long = '珠心算適性數學課程' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.repeat(6)
const student = {id:8,studentNo:'S0000000008',name:unsafe,sex:'男',grade:'一年級',school:'SCHOOL_SENTINEL',tel:'0900000000',address:'ADDRESS_SENTINEL',birth:'2020-01-01',status:1,version:4,teachingNote:unsafe,administrativeNote:'ADMIN_NOTE_SENTINEL'}
const course={id:7,courseNo:'CR0000001',name:long,teacherName:'TEACHER_SENTINEL',time:'週一16:00–17:00',price:500,type:'依堂數計費',start:'2026-12-01',effectiveStart:'2026-12-01',enrollmentId:9}
const attendance={courseName:'ATTENDANCE_ROW_SENTINEL',time:'2026-12-07 16:00',content:long,statusText:'待核對',reason:'REASON_SENTINEL',courseId:7,calendarId:4}
const makeup={id:17,original:'MAKEUP_ROW_SENTINEL',label:'已安排',originalStatus:'請假',target:'2026-12-12 16:00',credit:'尚無折抵',originalUrl:'/cramschool/attend/courses/7/calendar/4/students'}
const session={id:4,CourseId:7,startDay:'2026-12-12',time:'16:00–17:00',courseName:long,teacherName:'老師 A',roomName:'小教室',label:'已排定',offset:60,duration:60,leftPercent:0,widthPercent:100}
const tabKeys=['profile','courses','attendance','makeup','billing','audit']
const tabLabels=['基本資料','修課紀錄','出缺席','補課','帳務','異動紀錄']
const common={user:admin,student,active:true,ownerProfile:true,csrfToken:'fixture-csrf',sexList:SEX_OPTIONS,gradeList:STUDENT_GRADE_OPTIONS,allowed:true,course,sessions:{past:[],future:[],ongoing:[],pending:[],review:[]},currentCourses:[course],history:[],rows:[],balanceText:'NT$ 123,456,789',pendingCount:1,pendingMakeups:1,absenceDecisions:2,compensationReview:3,absenceDecisionUrl:"/admin/students/8?tab=makeup&makeupResolution=unreviewed",compensationReviewUrl:"/admin/students/8?tab=makeup&makeupResolution=review",hasPending:true,courseUrl:'/admin/students/8?tab=courses',makeupUrl:'/admin/students/8?tab=makeup',attendanceUrl:'/admin/students/8?tab=attendance',billingUrl:'/admin/students/8?tab=billing',tabLinks:[],courseOptions:[{id:7,name:long,selected:true}],makeupOptions:[{value:'',label:'全部紀錄',selected:true}],enrolledCourses:[course],students:[{...student,currentCourses:[long]}],activeStatus:1,leftStatus:2,status:'active',directoryPath:'/admin/students',clearFilterUrl:'/admin/students?status=active',detailQuery:'page=1&status=active',count:1,statusCards:[{label:'在學',total:1,url:'/admin/students?status=active',selected:true}],courses:[course],imageAccept:'image/png,image/jpeg,image/webp,image/gif',today:'2026-12-08',selectedSex:'男',selectedGrade:'一年級',token:'fixture-confirmation',confirmation:'fixture-confirmation',enrollmentId:9}
const teacherStudent={id:8,studentNo:student.studentNo,name:unsafe,grade:student.grade,teachingNote:unsafe}
const teacherCtx={user:teacher,restrictedProfile:true,ownerProfile:false,student:teacherStudent,enrolledCourses:[course],makeupSessions:[{courseId:7,calendarId:4,start:'2026-12-12 16:00'}]}
const tab=key=>({...Object.fromEntries(tabKeys.map(k=>[k+'Tab',k===key])),tabLinks:tabKeys.map((k,i)=>({label:tabLabels[i],url:'/admin/students/8?tab='+k,selected:k===key}))})
const calendar={studentId:8,day:'2026-12-12',month:'2026-12',mode:'month',viewScope:'classes',canSelectTeacherScope:true,monthView:true,monthCells:[{inMonth:true,date:'2026-12-12',number:12,selected:true,rows:[session],dayUrl:'/cramschool/timetable?date=2026-12-12&mode=day&studentId=8&viewScope=classes'}],columns:[{name:'12/12（六）',rows:[session]}],hours:['15:00','16:00','17:00'],printSessions:[session],teachers:[teacher],rooms:[{id:1,name:'小教室',isActive:true}],previous:'?date=2026-11-12',today:'?date=2026-12-08',next:'?date=2027-01-12'}
// Each case has independent data markers, not just a common title or select option.
const cases=[
 ['01','students/index',{manageStudents:true,workspaceTitle:'學生管理'},['新增學生',long,'/admin/students/8?page=1&status=active'],['?_method=DELETE']],
 ['01-empty','students/index',{manageStudents:true,workspaceTitle:'學生管理',students:[]},['沒有符合條件的學生']],
 ['02','admin/students/form',{student:null,selectedSex:'',selectedGrade:'',formValues:{name:unsafe},duplicateCandidates:[{...student,match:'姓名相同'}],duplicateConfirmation:'duplicate-fixture'},['共用備註','同一學生的各課程共用','name="_csrf"','name="duplicateConfirmation"','duplicate-fixture','/assets/workspace/avatars/neutral.png'],['name="version"']],
 ['03','admin/students/detail',{...tab('profile')},['共用備註','同一學生的各課程共用','id="profile-name"','ADMIN_NOTE_SENTINEL','檢查刪除資格','學籍管理','/assets/workspace/avatars/male.png','未決定補償 2 筆','補償資料待核對 3 筆']],
 ['03-female','admin/students/detail',{...tab('profile'),student:{...student,sex:'女'}},['/assets/workspace/avatars/female.png'],['data-student-avatar-image']],
 ['03-photo','admin/students/detail',{...tab('profile'),student:{...student,image:'/upload/fixture.png'}},['/assets/workspace/avatars/male.png','data-student-avatar-image src="/upload/fixture.png"']],
 ['03-unknown','admin/students/detail',{...tab('profile'),active:false,student:{...student,status:99}},['學籍資料待核對'],['/admin/students/8/reactivate','/admin/students/8/departure','/admin/students/8/enrolls']],
 ['03-courses','admin/students/detail',{...tab('courses')},[long,'/admin/students/8/courses/7/enrolls/9/withdraw']],
 ['04','admin/students/form',{student:{...student,image:'/upload/fixture.png'}},['共用備註','同一學生的各課程共用','name="version"','name="removeImage"','name="teachingNote"']],
 ['04-stale','admin/students/form',{staleProfile:true,formError:'過期資料'},['另開最新資料核對','過期資料'],['儲存資料']],
 ['05','admin/students/enrollment',{availableCourses:[course],existingCourses:[]},[long,'TEACHER_SENTINEL','週一16:00–17:00','/admin/students/8/courses/7/enrolls/add']],
 ['05-add','admin/students/enrollment-add',{scheduledCount:1,upcomingSessions:[{start:'2026-12-12 16:00',end:'2026-12-12 17:00'}]},['name="confirmation"','fixture-confirmation','確認加入','2026-12-12 16:00']],
 ['05-blocked','admin/students/enrollment-add',{allowed:false,conflicts:[{course:'衝堂課程',start:'16:00',end:'17:00'}]},['衝堂課程'],['確認加入','name="confirmation"']],
 ['06','admin/students/enrollment-withdraw',{lastCourse:true},['name="enrollmentId"','name="confirmation"','最後一筆有效選課','確認退選']],
 ['07','admin/students/detail',{...tab('attendance'),rows:[attendance],attendanceSummary:[{label:'待核對',count:1}],prevUrl:'/admin/students/8?tab=attendance',nextUrl:'/admin/students/8?tab=attendance&detailPage=3',pageLinks:[{number:2,isCurrent:true}]},['ATTENDANCE_ROW_SENTINEL','REASON_SENTINEL','/cramschool/attend/courses/7/calendar/4/students','name="attendMonth"'],['stu-makeup-groups','name="makeupResolution"']],
 ['07-empty','admin/students/detail',{...tab('attendance')},['目前沒有符合條件的正式課堂紀錄。'],['stu-makeup-groups']],
 ['08','admin/students/detail',{...tab('makeup'),makeupGroups:[{label:'已安排',rows:[makeup]},{label:'已結案',rows:[]}]},['stu-makeup-groups','MAKEUP_ROW_SENTINEL','本頁 1 筆','本頁 0 筆','/cramschool/makeups?studentId=8&attendId=17'],['name="attendMonth"','ATTENDANCE_ROW_SENTINEL']],
 ['09','admin/students/detail',{...tab('billing'),rows:[{id:23,month:'2026-12',number:'BILL_SENTINEL',status:'正式帳單',total:'NT$ 500',paid:'NT$ 0',remaining:'NT$ 500',refund:'NT$ 0'}]},['BILL_SENTINEL','草稿不計入正式應收','/cramschool/tuition/bills/23']],
 ['10','admin/students/departure',{activeCourses:[course],compensation:[{courseName:long,attendId:17,needsDecision:true,needsReason:true,label:'已安排',choices:[{value:'retain',label:'保留原安排'},{value:'cancel',label:'取消安排'}]}],categories:['家庭因素','其他']},['離校立即生效','name="decisions[17]"','name="decisionReasons[17]"','name="confirmation"']],
 ['11','admin/students/reactivate',{student:{...student,status:2}},['確認重新入校','name="version"','不自動恢復選課']],
 ['12','admin/students/delete',{deletionChecks:[{label:'學籍歷史',blocked:false}]},['確認刪除','name="confirm"','學籍歷史']],
 ['12-blocked','admin/students/delete',{allowed:false,blockers:['已有選課'],deletionChecks:[{label:'選課及單堂資格',blocked:true}]},['已有選課','不符合'],['name="confirm"','確認刪除</button>']],
 ['13','admin/students/promotion',{year:115,batchLimit:500,candidateCount:1,candidates:[{name:'PROMOTION_SENTINEL',studentNo:student.studentNo,from:'國小六年級',to:'國中一年級',selection:'8:4'}]},['PROMOTION_SENTINEL','name="selected"','value="8:4"','data-promotion-limit="500"']],
 ['14','admin/students/detail',{...tab('audit'),rows:[{action:'批次升年級',time:'2026-12-07',actor:'驗收管理員',changes:[{label:'最近批次升級學年度',before:'—',after:'115'}]}]},['最近批次升級學年度','批次升年級']],
 ['15','students/index',{...teacherCtx,manageStudents:false,workspaceTitle:'學生名單',students:[teacherStudent],directoryPath:'/cramschool/students',detailQuery:'page=1',clearFilterUrl:'/cramschool/students'},['本人授課及歷史紀錄','/cramschool/students/8?page=1'],['SCHOOL_SENTINEL','0900000000','新增學生']],
 ['16','students/detail',teacherCtx,['共用備註','同一學生的各課程共用','指定補課點名','/cramschool/attend/courses/7/calendar/4/students','/assets/workspace/avatars/neutral.png','目前修課','/cramschool/timetable?studentId=8','/cramschool/students/8/courses/7/attend','/cramschool/courses/7/calendar'],['name="teachingNote"','ADMIN_NOTE_SENTINEL','SCHOOL_SENTINEL','0900000000','ADDRESS_SENTINEL','stu-teacher-tabs','合法課程','本人歷史紀錄','#student-8">學生名單</a>']],
 ['16-owner','students/detail',{...teacherCtx,ownerProfile:true,student:{...teacherStudent,version:4,school:student.school,tel:student.tel}},['共用備註','同一學生的各課程共用','name="teachingNote"','SCHOOL_SENTINEL','0900000000','目前修課','/cramschool/timetable?studentId=8','/cramschool/students/8/courses/7/attend','/cramschool/courses/7/calendar'],['ADMIN_NOTE_SENTINEL','ADDRESS_SENTINEL','stu-teacher-tabs','合法課程','本人歷史紀錄','#student-8">學生名單</a>']],
 ['16-note-error','students/detail',{...teacherCtx,ownerProfile:true,student:{...teacherStudent,version:4},noteError:true,noteDraft:'NOTE_DRAFT_SENTINEL'},['共用備註','同一學生的各課程共用','NOTE_DRAFT_SENTINEL','teacher-note-error','name="teachingNote"','目前修課','/cramschool/timetable?studentId=8','/cramschool/students/8/courses/7/attend','/cramschool/courses/7/calendar'],['ADMIN_NOTE_SENTINEL','stu-teacher-tabs','合法課程','本人歷史紀錄','#student-8">學生名單</a>']],
 ['16-note-stale','students/detail',{...teacherCtx,ownerProfile:true,student:{...teacherStudent,version:4},staleNote:true,noteDraft:'NOTE_STALE_SENTINEL'},['共用備註','同一學生的各課程共用','NOTE_STALE_SENTINEL','另開最新資料','目前修課','/cramschool/timetable?studentId=8','/cramschool/students/8/courses/7/attend','/cramschool/courses/7/calendar'],['name="teachingNote"','ADMIN_NOTE_SENTINEL','stu-teacher-tabs','合法課程','本人歷史紀錄','#student-8">學生名單</a>']],
 ['course-roster-grade','courses/students',{user:teacher,students:[{id:8,name:'GRADE_SENTINEL_A'+long,studentNo:'S0000000008',grade:'七年級',school:long},{id:9,name:'GRADE_SENTINEL_B',studentNo:'S0000000009',grade:'一年級'},{id:10,name:'GRADE_SENTINEL_C',studentNo:'S0000000010',grade:null},{id:11,name:'GRADE_SENTINEL_D',studentNo:'S0000000011',grade:'舊年級異常'}]},['國中一年級','國小一年級','待核對','舊年級異常（待核對）','GRADE_SENTINEL_C'],['>七年級<','>一年級<']],
 ['16-history','students/attendance',{...teacherCtx,canReadProfile:false,canReadRoster:false,totalCount:205,prevUrl:'/cramschool/students/8/courses/7/attend?historyPage=1',nextUrl:'/cramschool/students/8/courses/7/attend?historyPage=3',pageLinks:[{number:1,url:'/cramschool/students/8/courses/7/attend?historyPage=1'},{number:2,isCurrent:true},{number:3,url:'/cramschool/students/8/courses/7/attend?historyPage=3'},{number:4,url:'/cramschool/students/8/courses/7/attend?historyPage=4'},{number:5,url:'/cramschool/students/8/courses/7/attend?historyPage=5'},{isGap:true},{number:11,url:'/cramschool/students/8/courses/7/attend?historyPage=11'}],attends:[{calendarId:4,startAtText:'2026-12-07 16:00',content:'HISTORY_SENTINEL',statusText:'出席'}]},['HISTORY_SENTINEL','出席狀況','回本人課堂紀錄','本頁 1 筆，共 205 筆','出缺席紀錄分頁','/cramschool/students/8/courses/7/attend?historyPage=3'],['ADMIN_NOTE_SENTINEL','回課程學生名單','回學生資料']],
 ['16-history-roster','students/attendance',{...teacherCtx,canReadProfile:true,canReadRoster:true,totalCount:1,attends:[{calendarId:4,startAtText:'2026-12-07 16:00',content:'HISTORY_SENTINEL',statusText:'出席'}]},['HISTORY_SENTINEL','回課程學生名單','回學生資料'],['ADMIN_NOTE_SENTINEL']],
 ['17','school/schedule/index',calendar,['class="stu-mobile-date"','/cramschool/timetable?date=2026-12-12&mode=day&studentId=8&viewScope=classes','ws-schedule-print-list',long]],
 ['17-day','school/schedule/index',{...calendar,mode:'day',monthView:false},['stu-mobile-schedule','ws-schedule-print-list',long]],
 ['course-reenroll','admin/courses/reenroll',{rows:[{id:8,name:unsafe,studentNo:student.studentNo,historyCount:2,label:'可重新選課',allowed:true},{id:9,name:'排除學生',studentNo:'S0000000009',historyCount:1,label:'學生已離校',allowed:false}],candidateCount:1,batchLimit:20},[long,'S0000000008','學生已離校','name="studentIds"','/admin/students/8/courses/7/enrolls/add?fromHistory=1'],['/admin/students/9/courses/7/enrolls/add',unsafe]],
 ['course-reenroll-confirm','admin/courses/reenroll-confirm',{courseId:7,rows:[{studentId:8,student,allowed:true,reasonText:'可加入'}],scheduledCount:1,upcomingSessions:[{start:'2026-12-12 16:00',end:'2026-12-12 17:00'}]},['name="confirmation"','name="studentIds"','確認整批加入','2026-12-12 16:00']],
 ['course-reenroll-blocked','admin/courses/reenroll-confirm',{courseId:7,allowed:false,rows:[{studentId:8,student,reasonText:'衝堂或相關資料待核對',conflicts:[{course:long,start:'16:00',end:'17:00'}]}]},['衝堂或相關資料待核對',long],['name="confirmation"','確認整批加入']],
 ['course-close','admin/courses/close-confirm',{courseId:7,enrollmentCount:1,enrollments:[{studentId:8,studentNo:student.studentNo,name:unsafe}],drafts:[{id:23,version:4}],draftKey:'fixture-close-key',reason:'結束課程'},[long,'S0000000008','將結束的修課（1 位）','草稿 #23','fixture-close-key','確認結束修課並關課'],[unsafe]]
]
// Handlebars escapes '=' and '&' inside interpolated attributes. Compare the
// browser-visible href, not the serialized HTML, and keep raw XSS checks intact.
function decodeHref(value){
 const entities={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>'}
 return value.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|quot|apos|lt|gt);/gi,(entity,key)=>{
  if(key[0]!=='#')return entities[key.toLowerCase()]??entity
  const hex=key[1].toLowerCase()==='x', code=Number.parseInt(key.slice(hex?2:1),hex?16:10)
  return code>0&&code<=0x10ffff&&!(code>=0xd800&&code<=0xdfff)?String.fromCodePoint(code):entity
 })
}
function hasMarker(html,marker){
 if(marker.startsWith('/')&&marker.includes('?')){
  return Array.from(html.matchAll(/<a\b[^>]*?\shref="([^"]*)"/gi),match=>decodeHref(match[1])).includes(marker)
 }
 return html.includes(marker)
}
async function main(){
 const args=process.argv.slice(2)
 assert.ok(args.length===0||(args.length===2&&args[0]==='--out'),'Usage: node scripts/student-render-smoke.js [--out new-directory]')
 const {create}=require('express-handlebars')
 const hbs=create({helpers:require('../config/handlebars-helpers'),partialsDir:path.join(views,'partials'),layoutsDir:path.join(views,'layouts'),defaultLayout:'workspace'})
 const results=[]
 for(const [id,view,overrides,required,forbidden=[]] of cases){
  const html=await hbs.renderView(path.join(views,view+'.handlebars'),{...common,...overrides,layout:'workspace',settings:{views},cache:false})
  for(const marker of required)assert.ok(hasMarker(html,marker),`${id}: missing ${marker}`)
  for(const marker of forbidden)assert.ok(!hasMarker(html,marker),`${id}: unexpected ${marker}`)
  assert.ok(!html.includes(unsafe),`${id}: unescaped student input`)
  results.push([id,html]);console.log(`VIEW-${id}: render passed`)
 }
 if(args.length){const out=path.resolve(args[1]);fs.mkdirSync(out,{recursive:false});for(const [id,html] of results)fs.writeFileSync(path.join(out,id+'.html'),html,{flag:'wx'});console.log('Synthetic HTML exported for browser testing.')}
 console.log(`Template fixture checks: ${cases.length}/${cases.length}`)
}
if(require.main===module)main().catch(error=>{console.error('Student template smoke failed:',error.message);process.exitCode=1})
module.exports={cases,common,hasMarker}
