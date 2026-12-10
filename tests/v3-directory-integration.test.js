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
 assert.equal(r.data.status,'active');assert.equal(r.data.clearFilterUrl,'/admin/students?status=active');assert.deepEqual(r.data.statusCards.map(c=>c.total),[30,23,7]);assert.equal(r.data.statusCards[1].selected,true);assert.match(r.data.statusCards[2].url,/status=left/)
 const bad=response();await controller.getAdminStudentListPage({user:admin,query:{status:'bad'}},bad);assert.equal(bad.code,400)
 const invalid=response();await controller.getStudentListPage({user:teacher,query:{courseId:'none'}},invalid);assert.equal(invalid.code,400)
 const root='/admin/students?page=2&courseId=none&q=Lee&status=left'
 assert.equal(returnUrl(navigationFor(navigationUrl(navigationFor(root,true),'/admin/students/8/edit'),true),'/admin/students'),root.replace('&status=left','&status=left'))
})

test('admin workspace denies non-admin and disabled admin and rejects malformed ids and filters before profile read',async()=>{
 let reads=0
 const c=load('adminStudentController',{'../services/profileImageService':{},'../utils/imageStorage':{},'../services/studentService':{getAdminStudentDetails:async()=>{reads++;throw Error('must not read')}},'../services/studentWorkspaceService':{readWorkspace:async()=>{throw Error('must not read')},tabs:['profile','courses','attendance','makeup','billing','audit'],pageSize:20}})
 const res=()=>({...response(),sendStatus(code){this.code=code;return this}})
 for(const user of [teacher,{...admin,isActive:false},null]){
  const r=res();await c.getStudentDetailsPage({user,params:{studentId:'2'},query:{}},r);assert.equal(r.code,403)
 }
 for(const [studentId,query] of [['02',{}],['2e1',{}],['2147483648',{}],['2',{tab:['profile','audit']}],['2',{detailPage:'0'}],['2',{attendMonth:'2026-13'}],['2',{attendCourse:['7']}],['2',{makeupResolution:'invalid'}],['2',{makeupResolution:['pending']}]]){
  const r=res();await c.getStudentDetailsPage({user:admin,params:{studentId},query},r);assert.equal(r.code,400)
 }
 assert.equal(reads,0)
})
test('makeup workspace filter and page survive pagination and navigation; out-of-range page returns to last valid page',async()=>{
 const calls=[];const c=load('adminStudentController',{'../services/profileImageService':{},'../utils/imageStorage':{},'../services/studentService':{getAdminStudentDetails:async id=>({id,status:1})},'../services/studentWorkspaceService':{readWorkspace:async(s,v,q)=>(calls.push(q),{count:45}),tabs:['profile','courses','attendance','makeup','billing','audit'],pageSize:20}})
 const req={user:admin,params:{studentId:'2'},query:{tab:'makeup',makeupResolution:'scheduled',detailPage:'2'}}
 const r=response();await c.getStudentDetailsPage(req,r);assert.equal(r.view,'admin/students/detail');assert.equal(calls[0].offset,20);assert.equal(calls[0].makeupResolution,'scheduled');assert.equal(r.data.makeupOptions.find(o=>o.selected).value,'scheduled');assert.match(r.data.nextUrl,/detailPage=3&makeupResolution=scheduled/);assert.match(r.data.prevUrl,/detailPage=1&makeupResolution=scheduled/)
 const x=response();await c.getStudentDetailsPage({...req,query:{...req.query,detailPage:'99'}},x);assert.equal(x.code,302);assert.match(x.url,/detailPage=3&makeupResolution=scheduled/)
})

test('student form shows explicit field errors and does not default invalid sex or grade',async()=>{
 const c=load('adminStudentController',{'../services/profileImageService':{},'../utils/imageStorage':{},'../services/studentService':{createStudent:async()=>({created:false,reason:'INVALID_PROFILE',fields:['sex','grade','teachingNote']})}})
 const initial=response();c.getCreateStudentPage({},initial);assert.equal(initial.data.selectedSex,'');assert.equal(initial.data.selectedGrade,'');assert.match(initial.data.today,/^\d{4}-\d{2}-\d{2}$/)
 const r=response();await c.createStudent({user:admin,body:{name:'測試',sex:'bad',grade:'bad',teachingNote:'保留文字'}},r)
 assert.equal(r.code,400);assert.equal(r.view,'admin/students/form');assert.equal(r.data.formValues.teachingNote,'保留文字');assert.equal(r.data.selectedSex,'');assert.equal(r.data.selectedGrade,'');assert.deepEqual(Object.keys(r.data.fieldErrors),['sex','grade','teachingNote'])
})

test('photo retry returns only safe recovery evidence and discards each failed upload; native response remains unchanged',async()=>{
 const calls=[];let result={created:false,reason:'POSSIBLE_DUPLICATE',candidates:[{id:7,name:'<script>candidate</script>',studentNo:'S0000000007',grade:'七年級',status:1,match:'姓名相同',tel:'PRIVATE',birth:'PRIVATE'}],token:'a'.repeat(64)}
 const c=load('adminStudentController',{'../services/profileImageService':{discardUnusedProfileImage:async url=>calls.push(['discard',url])},'../utils/imageStorage':{saveImage:async()=>({url:'/upload/fixture.png'}),discardTempFile:async p=>calls.push(['temp',p])},'../services/studentService':{createStudent:async()=>result}})
 const req={user:admin,get:k=>k==='X-Student-Photo-Retry'?'1':undefined,body:{name:'測試'},file:{path:'/private/temp'},flash:()=>{}}
 const r=()=>({...response(),locals:{},json(data){this.data=data;return this}})
 let x=r();await c.createStudent(req,x);assert.equal(x.code,409);assert.equal(x.data.studentPhotoRetry,true);assert.equal(x.data.duplicateConfirmation,'a'.repeat(64));assert.equal(x.data.duplicateCandidates[0].grade,'國中一年級');assert.doesNotMatch(JSON.stringify(x.data),/PRIVATE|\/private\/temp|\/upload\/fixture/);assert.deepEqual(calls,[['discard','/upload/fixture.png'],['temp','/private/temp']])
 x=r();await c.createStudent({...req,get:()=>undefined},x);assert.equal(x.view,'admin/students/form');assert.equal(x.data.photoReselect,true)
 result={created:true,studentId:7,studentNo:'S0000000007'};calls.length=0;x=r();await c.createStudent(req,x);assert.deepEqual(x.data,{studentPhotoSaved:true,redirect:'/admin/students/7'});assert.deepEqual(calls,[['temp','/private/temp']])
})

test('photo retry stale edit never returns a fresh version or new confirmation; preserves native error behavior',async()=>{
 const calls=[];const c=load('adminStudentController',{'../services/profileImageService':{discardUnusedProfileImage:async url=>calls.push(url)},'../utils/imageStorage':{saveImage:async()=>({url:'/upload/new.png'}),discardTempFile:async p=>calls.push(p)},'../services/studentService':{updateStudent:async()=>({updated:false,reason:'STALE_VERSION'}),getAdminStudentDetails:async()=>({id:7,version:9,status:1,name:'PRIVATE_CURRENT'})}})
 const req={user:admin,params:{studentId:'7'},get:()=> '1',body:{version:'4',name:'輸入'},file:{path:'/private/temp'}}
 const res={...response(),locals:{},json(data){this.data=data;return this}}
 await c.updateStudent(req,res);assert.equal(res.code,409);assert.equal(res.data.staleProfile,true);assert.equal(res.data.latestUrl,'/admin/students/7/edit');assert.equal(res.data.duplicateConfirmation,null);assert.doesNotMatch(JSON.stringify(res.data),/PRIVATE_CURRENT|"version"/);assert.deepEqual(calls,['/upload/new.png','/private/temp'])
})

test('teacher note recovery preserves draft only after current owner scope is rechecked and never upgrades a stale version',async()=>{
 let reason='INVALID_PROFILE',owner=true,currentVersion=4;const scope={admin:false,teacherId:7};let detailReads=0
 const c=load('studentController',{'../services/studentService':{updateTeachingNote:async()=>({updated:false,reason}),getStudentDetails:async()=>{detailReads++;return owner?{ownerProfile:true,student:{id:7,version:currentVersion,teachingNote:'current'}}:null}},'../policies/resourceScope':{resourceScope:async()=>scope}})
 const req={user:teacher,params:{studentId:'7'},query:{page:'2'},body:{version:'4',teachingNote:'字'.repeat(2001)}}
 const r=()=>({...response(),sendStatus(code){this.code=code;return this}})
 let x=r();await c.updateTeachingNote(req,x);assert.equal(x.code,400);assert.equal(x.view,'students/detail');assert.equal(x.data.noteError,true);assert.equal(x.data.staleNote,false);assert.equal(x.data.noteDraft,req.body.teachingNote)
 currentVersion=5;x=r();await c.updateTeachingNote(req,x);assert.equal(x.code,409);assert.equal(x.data.staleNote,true);assert.equal(x.data.noteError,false)
 reason='INVALID_VERSION';x=r();await c.updateTeachingNote(req,x);assert.equal(x.code,409);assert.equal(x.data.staleNote,true)
 owner=false;x=r();await c.updateTeachingNote(req,x);assert.equal(x.code,404);assert.equal(x.data,undefined);assert.equal(detailReads,4)
 reason='FORBIDDEN';x=r();await c.updateTeachingNote(req,x);assert.equal(x.code,404);assert.equal(detailReads,4)
})

test('teacher history page carries current roster permission independently from historical attendance',async()=>{
 const scope={admin:false,teacherId:7};let canReadRoster=false
 const c=load('studentController',{'../services/studentService':{getStudentAttendanceHistory:async q=>{assert.equal(q.scope,scope);return {student:{id:7},course:{id:8},attends:[],count:0,canReadProfile:false,canReadRoster}}},'../policies/resourceScope':{resourceScope:async()=>scope}})
 const req={user:teacher,params:{studentId:'7',courseId:'8'}}
 let x=response();await c.getStudentAttendanceHistoryPage(req,x);assert.equal(x.data.canReadRoster,false);assert.equal(x.data.canReadProfile,false)
 canReadRoster=true;x=response();await c.getStudentAttendanceHistoryPage(req,x);assert.equal(x.data.canReadRoster,true)
})

test('course attendance history validates page input, passes bounded window and redirects only after authorized count',async()=>{
 const scope={admin:false,teacherId:7};const calls=[];let allowed=true
 const c=load('studentController',{'../services/studentService':{getStudentAttendanceHistory:async q=>{calls.push(q);return allowed?{student:{id:7},course:{id:8},attends:[],count:45,canReadProfile:false,canReadRoster:false}:null}},'../policies/resourceScope':{resourceScope:async()=>scope}})
 const req={user:teacher,params:{studentId:'7',courseId:'8'}}
 const invalid={...response(),sendStatus(code){this.code=code;return this}};await c.getStudentAttendanceHistoryPage({...req,query:{historyPage:['2']}},invalid);assert.equal(invalid.code,400);assert.equal(calls.length,0)
 const r=response();await c.getStudentAttendanceHistoryPage({...req,query:{historyPage:'2'}},r);assert.equal(calls[0].offset,20);assert.equal(calls[0].limit,20);assert.equal(r.data.totalCount,45);assert.match(r.data.nextUrl,/attend\?historyPage=3$/);assert.equal(returnUrl(navigationFor('/cramschool/students/7/courses/8/attend?historyPage=2',false),'/cramschool/students'),'/cramschool/students')
 const deep=response();await c.getStudentAttendanceHistoryPage({...req,query:{historyPage:'100'}},deep);assert.equal(deep.code,302);assert.match(deep.url,/attend\?historyPage=3$/)
 allowed=false;const denied={...response(),sendStatus(code){this.code=code;return this}};await c.getStudentAttendanceHistoryPage({...req,query:{historyPage:'100'}},denied);assert.equal(denied.code,404);assert.equal(denied.url,undefined)
})

test('formal directory fixtures agree with actual admin and teacher directory controller query contracts',async()=>{
 const {cases,common}=require('../scripts/student-render-smoke')
 const result={rows:[{id:8}],count:1,courses:[],totals:{all:1,active:1,left:0}}
 const c=load('studentDirectoryController',{'../services/studentService':{getAdminStudentsPage:async()=>result,getStudentsPage:async()=>result},'../policies/resourceScope':{resourceScope:async()=>({teacherId:2})}})
 for(const [id,user,query,method] of [['01',admin,{status:'active'},'getAdminStudentListPage'],['15',teacher,{},'getStudentListPage']]){
  const r=response();await c[method]({user,query},r)
  const [,,overrides,required]=cases.find(([key])=>key===id)
  const fixture={...common,...overrides}
  for(const field of ['detailQuery','directoryPath','clearFilterUrl'])assert.equal(fixture[field],r.data[field],field)
  assert.ok(required.includes(`${r.data.directoryPath}/8?${r.data.detailQuery}`))
  if(id==='01')assert.equal(fixture.status,r.data.status)
 }
})
