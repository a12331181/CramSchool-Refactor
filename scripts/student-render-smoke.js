// Real Handlebars rendering, synthetic fixtures only. Does not start Express or touch a DB.
const path = require('node:path')
const assert = require('node:assert/strict')
const { create } = require('express-handlebars')
const { STUDENT_GRADE_OPTIONS } = require('../services/studentProfileRules')
const { SEX_OPTIONS } = require('../constants/profileOptions')
const views = path.resolve(__dirname, '../views')
const hbs = create({ helpers: require('../config/handlebars-helpers'), partialsDir: path.join(views, 'partials'), layoutsDir: path.join(views,'layouts'), defaultLayout: 'workspace' })
const admin = {id:1,name:'驗收管理員',isAdmin:true,isActive:true}
const teacher = {id:2,name:'驗收教師',isAdmin:false,isActive:true}
const unsafe = '<script>studentRenderSentinel()</script>'
const student = {id:8,studentNo:'S2026000008',name:unsafe,sex:'男',grade:'一年級',school:'測試學校',tel:'0900000000',address:'測試地址',birth:'2020-01-01',status:1,version:4,teachingNote:unsafe,administrativeNote:'ADMIN_NOTE_SENTINEL'}
const common = {user:admin,student,active:true,ownerProfile:true,csrfToken:'fixture-csrf',sexList:SEX_OPTIONS,gradeList:STUDENT_GRADE_OPTIONS,allowed:true,course:{id:7,name:'測試數學',price:500,type:'session'},sessions:{past:[],future:[],pending:[],review:[]},currentCourses:[],history:[],rows:[],balanceText:'NT$ 0',pendingCount:0,pendingMakeups:0,tabLinks:[],courseOptions:[],makeupOptions:[],enrolledCourses:[]}
const teacherCtx = {user:teacher,restrictedProfile:true,ownerProfile:false,student:{id:8,studentNo:student.studentNo,name:unsafe,grade:student.grade,teachingNote:unsafe}}
const cases = [
 ['01','students/index',{manageStudents:true,workspaceTitle:'學生管理',students:[student],directoryPath:'/admin/students'},'新增學生'],
 ['02','admin/students/form',{student:null,formValues:{name:unsafe}},'name="_csrf"'],
 ['03','admin/students/detail',{profileTab:true},'待辦及核對事項'],
 ['03-courses','admin/students/detail',{coursesTab:true},'目前修課'],
 ['04','admin/students/form',{},'name="version"'],
 ['05','admin/students/enrollment',{availableCourses:[common.course]},'可加入課程'],
 ['05-add','admin/students/enrollment-add',{},'確認選課'],
 ['06','admin/students/enrollment-withdraw',{},'確認退選'],
 ['07','admin/students/detail',{attendanceTab:true},'缺課率及完整分析'],
 ['08','admin/students/detail',{makeupTab:true},'makeupResolution'],
 ['09','admin/students/detail',{billingTab:true},'草稿不計入正式應收'],
 ['10','admin/students/departure',{},'離校立即生效'],
 ['11','admin/students/reactivate',{student:{...student,status:2}},'確認重新入校'],
 ['12','admin/students/delete',{},'確認刪除'],
 ['12-blocked','admin/students/delete',{allowed:false,reasons:['已有選課']},'無法刪除'],
 ['13','admin/students/promotion',{year:115,candidates:[]},'學年度升級預覽'],
 ['14','admin/students/detail',{auditTab:true},'學生異動紀錄'],
 ['15','students/index',{...teacherCtx,manageStudents:false,students:[teacherCtx.student],directoryPath:'/cramschool/students'},'本人授課及歷史紀錄'],
 ['16','students/detail',teacherCtx,'教學備註'],
 ['16-owner','students/detail',{...teacherCtx,ownerProfile:true,student:{...teacherCtx.student,version:4,school:student.school,tel:student.tel}},'name="teachingNote"'],
 ['16-history','students/attendance',{...teacherCtx,attends:[]},'出席狀況'],
 ['17','school/schedule/index',{day:'2026-12-07',mode:'month'},'月曆課表']
]
async function main(){
 for(const [id,view,overrides,marker] of cases){
  const html=await hbs.renderView(path.join(views,view+'.handlebars'),{...common,...overrides,layout:'workspace',settings:{views},cache:false})
  assert.ok(html.includes(marker),`${id}: missing expected marker`)
  assert.ok(!html.includes(unsafe),`${id}: unescaped student input`)
  if(id==='16'){
   assert.ok(!html.includes('name="teachingNote"'),'substitute must not receive edit form')
   assert.ok(!html.includes('ADMIN_NOTE_SENTINEL'),'substitute must not receive administrative note')
  }
  if(id==='12-blocked')assert.ok(!html.includes('name="confirm"'),'blocked deletion must not receive submit form')
  console.log(`VIEW-${id}: render passed`)
 }
 console.log(`Template fixture checks: ${cases.length}/${cases.length}`)
}
main().catch(error=>{console.error('Student template smoke failed:',error.message);process.exitCode=1})
