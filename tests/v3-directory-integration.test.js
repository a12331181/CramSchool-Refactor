const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { navigationFor, navigationUrl, returnUrl } = require('../utils/workspaceNavigation')
const workspacePage = require('../config/workspace-pages')
function load(name, deps) {
  const file = require.resolve('../controllers/' + name), original = Module._load
  if(name==='adminStudentController' && !Object.hasOwn(deps,'../services/studentWorkspaceService')) deps['../services/studentWorkspaceService']={readWorkspace:async()=>({}),tabs:['profile','courses','attendance','makeup','billing','audit'],pageSize:20}
  delete require.cache[file]
  Module._load = function (request, parent, ...rest) {
    if (parent?.filename === file && Object.hasOwn(deps, request)) return deps[request]
    return original.call(this, request, parent, ...rest)
  }
  try { return require(file) } finally { Module._load = original; delete require.cache[file] }
}
const admin = {id:1,isActive:true,isAdmin:true}, teacher = {id:2,isActive:true,isAdmin:false}
const response = () => ({req:{get:()=>''},vary(){},status(code){this.code=code;return this},send(){},redirect(code,url){this.code=code;this.url=url;return this},render(view,data){this.view=view;this.data=data;return this}})
test('legacy course directory redirects only effective admins; teachers keep the scoped read',async()=>{
 const scope={admin:false,teacherId:8}, controller=load('courseController',{
  '../services/calendarService':{},'../services/courseService':{getCourseDirectoryPage:async q=>(assert.equal(q.scope,scope),{courses:[],count:0})},'../policies/resourceScope':{resourceScope:async v=>(assert.equal(v,teacher),scope)}
 })
 const r=response();await controller.getCourseListPage({user:admin,query:{page:'2'}},r);assert.equal(r.url,'/admin/courses?page=2')
 const t=response();await controller.getCourseListPage({user:teacher,query:{}},t);assert.equal(t.view,'courses/index')
 const b=response();await controller.getCourseListPage({user:admin,query:{page:'-1'}},b);assert.equal(b.code,400)
})
test('legacy student directory retains validated query; non-admin uses only scoped directory',async()=>{
 const scope={admin:false,teacherId:8}, controller=load('studentDirectoryController',{'../services/studentService':{getStudentsPage:async q=>(assert.equal(q.scope,scope),{rows:[],count:0,courses:[]})},'../policies/resourceScope':{resourceScope:async v=>(assert.equal(v,teacher),scope)}})
 const r=response();await controller.getStudentListPage({user:admin,query:{page:'3',courseId:'7',q:'王 小',next:'//evil.test'}},r);assert.equal(r.url,'/admin/students?page=3&q=%E7%8E%8B+%E5%B0%8F&courseId=7')
 const t=response();await controller.getStudentListPage({user:teacher,query:{}},t);assert.equal(t.view,'students/index');assert.equal(t.data.manageStudents,false)
 const b=response();await controller.getStudentListPage({user:admin,query:{q:['bad']}},b);assert.equal(b.code,400)
})
test('admin detail uses the workspace result without a redundant teaching-scope read',async()=>{
 let status=1,reads=0;const controller=load('adminStudentController',{'../services/profileImageService':{},'../utils/imageStorage':{},'../services/studentService':{getAdminStudentDetails:async id=>({id,status}),getStudentDetails:async()=>{throw Error('redundant read')}},'../services/studentWorkspaceService':{readWorkspace:async(student,viewer,options)=>{reads++;assert.equal(viewer,admin);return {currentCourses:student.status===1?[{id:3}]:[]}},tabs:['profile','courses','attendance','makeup','billing','audit'],pageSize:20}})
 const req={user:admin,params:{studentId:'2'},query:{page:'4'}},r=response();await controller.getStudentDetailsPage(req,r);assert.equal(r.data.active,true);assert.deepEqual(r.data.currentCourses,[{id:3}]);assert.equal(reads,1)
 status=2;const r2=response();await controller.getStudentDetailsPage(req,r2);assert.equal(r2.data.active,false);assert.deepEqual(r2.data.currentCourses,[]);assert.equal(reads,2)
})
test('admin canonical lists keep return page through teaching details and never leak to teacher context',()=>{
 const courses='/admin/courses?page=3',students='/admin/students?page=2&courseId=7&q=Lee'
 const roster=navigationUrl(navigationFor(courses,true),'/cramschool/courses/8/enrolledstudents')
 assert.equal(returnUrl(navigationFor(roster,true),'/cramschool/courses'),courses)
 const diary=navigationUrl(navigationFor(courses,true),'/cramschool/courses/8/diaries?page=2')
 assert.equal(workspacePage('school/diaries/course-list',{user:admin,workspaceNav:navigationFor(diary,true)}).breadcrumbs[1].href,courses)
 const history=navigationUrl(navigationFor(students,true),'/cramschool/students/8/courses/7/attend')
 assert.equal(returnUrl(navigationFor(history,true),'/cramschool/students'),students)
 assert.equal(returnUrl(navigationFor(history,false),'/cramschool/students'),'/cramschool/students')
 const old=navigationFor('/cramschool/students/8?page=4&q=Lee',true)
 assert.equal(returnUrl(old,'/cramschool/students'),'/admin/students?page=4&q=Lee')
})
test('student admin directory uses 20 rows, independent totals, active default and validates filters',async()=>{
 const controller=load('studentDirectoryController',{'../services/studentService':{getAdminStudentsPage:async q=>{
  assert.equal(q.pageSize,20); assert.equal(q.status,'active'); assert.equal(q.courseId,'none');return {rows:[],count:0,courses:[],totals:{all:30,active:23,left:7}}
 }},'../policies/resourceScope':{resourceScope:async()=>({admin:true})}})
 const r=response();await controller.getAdminStudentListPage({user:admin,query:{courseId:'none',q:'王'}},r)
 assert.equal(r.data.status,'active');assert.deepEqual(r.data.statusCards.map(c=>c.total),[30,23,7]);assert.equal(r.data.statusCards[1].selected,true);assert.match(r.data.statusCards[2].url,/status=left/)
 const bad=response();await controller.getAdminStudentListPage({user:admin,query:{status:'bad'}},bad);assert.equal(bad.code,400)
 const invalid=response();await controller.getStudentListPage({user:teacher,query:{courseId:'none'}},invalid);assert.equal(invalid.code,400)
 const root='/admin/students?page=2&courseId=none&q=Lee&status=left'
 assert.equal(returnUrl(navigationFor(navigationUrl(navigationFor(root,true),'/admin/students/8/edit'),true),'/admin/students'),root.replace('&status=left','&status=left'))
})
