const test=require('node:test')
const assert=require('node:assert/strict')
const {createWorkspacePeopleController}=require('../controllers/workspacePeopleController')
const response=()=>({req:{get:()=>''},vary(){},sendStatus(code){this.code=code;return this},set(k,v){this[k]=v;return this},render(view,data){this.view=view;this.data=data;return this}})
test('employee landing loads only own teacher and effective policy, even for admin teacher',async()=>{
 const calls=[]
 const c=createWorkspacePeopleController({Teacher:{findOne:async q=>(calls.push(q.where),{id:8,name:'Own',status:1})},TeacherWorkPolicy:{findAll:async q=>(calls.push(q.where),[{mode:'teaching_only',effectiveOn:'2026-12-01'},{mode:'fixed',effectiveOn:'2027-01-01'}])},today:()=> '2026-12-04',workforcePending:()=>assert.fail('not personal data'),payrollReminders:()=>assert.fail('not personal data')})
 const r=response();await c.employee({user:{id:4,isActive:true,isAdmin:true},query:{teacherId:99}},r)
 assert.deepEqual(calls,[{UserId:4},{TeacherId:8}]);assert.equal(r.data.teachingOnly,true);assert.equal(r['Cache-Control'],'no-store');assert.equal(r.view,'employee/index')
})
test('admin landing refuses other viewers before any HR read; admin-only account personal landing has no teacher data',async()=>{
 const c=createWorkspacePeopleController({Teacher:{findOne:async()=>null},TeacherWorkPolicy:{findAll:()=>assert.fail('no teacher')},today:()=> '2026-12-04',workforcePending:()=>assert.fail('no permission'),payrollReminders:()=>assert.fail('no permission')})
 const r=response();await c.hr({user:{id:1,isActive:true,isAdmin:false}},r);assert.equal(r.code,403)
 const r2=response();await c.employee({user:{id:1,isActive:true,isAdmin:true}},r2);assert.equal(r2.data.teacher,null)
})
test('admin landing passes authenticated viewer to real pending and payroll reads',async()=>{
 const user={id:1,isActive:true,isAdmin:1};const c=createWorkspacePeopleController({workforcePending:async v=>(assert.equal(v,user),{leaves:2}),payrollReminders:async v=>(assert.equal(v,user),{total:3})})
 const r=response();await c.hr({user},r);assert.equal(r.data.workforce.leaves,2);assert.equal(r.data.payroll.total,3);assert.equal(r['Cache-Control'],'no-store')
})
