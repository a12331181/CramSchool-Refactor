const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { navigationFor, navigationUrl, returnUrl } = require('../utils/workspaceNavigation')
const workspacePage = require('../config/workspace-pages')
function load(name, deps) {
  const file = require.resolve('../controllers/' + name), original = Module._load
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
test('admin detail includes existing authorized teaching information only for active students',async()=>{
 let status=1,reads=0;const scope={admin:true},controller=load('adminStudentController',{'../services/profileImageService':{},'../utils/imageStorage':{},'../services/studentService':{getAdminStudentDetails:async id=>({id,status}),getStudentDetails:async(id,s)=>(assert.equal(s,scope),reads++,{enrolledCourses:[{id:3}]})},'../policies/resourceScope':{resourceScope:async v=>(assert.equal(v,admin),scope)}})
 const req={user:admin,params:{studentId:'2'},query:{page:'4'}},r=response();await controller.getStudentDetailsPage(req,r);assert.equal(r.data.active,true);assert.deepEqual(r.data.enrolledCourses,[{id:3}]);assert.equal(reads,1)
 status=2;const r2=response();await controller.getStudentDetailsPage(req,r2);assert.equal(r2.data.active,false);assert.deepEqual(r2.data.enrolledCourses,[]);assert.equal(reads,1)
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
