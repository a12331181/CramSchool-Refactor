const test = require('node:test')
const assert = require('node:assert/strict')
const { createEmployeeOverviewService } = require('../services/employeeOverviewService')
const { createWorkspacePeopleController } = require('../controllers/workspacePeopleController')
const admin = {id:4,isActive:true,isAdmin:true}
function fixture(publicationStatus='published', shiftPolicy=7){
 const calls=[], Op={lt:Symbol(),gt:Symbol(),in:Symbol()}
 const service=createEmployeeOverviewService({Op,Course:{},Teacher:{findOne:async q=>(calls.push(q.where),{id:9})},TeacherShift:{findOne:async q=>(calls.push(q.where),{TeacherWorkPolicyId:shiftPolicy,segments:[{start:780,end:900,breaks:[]}]})},Calendar:{findAll:async q=>(calls.push(q.where),assert.equal(q.limit,21),[{startAt:'2026-12-04T06:00:00Z',endAt:'2026-12-04T07:00:00Z',status:'scheduled','Course.name':'數學'}])},TeacherClockCorrection:{count:async q=>(calls.push(q.where),1)},TeacherLeaveRequest:{count:async q=>(calls.push(q.where),2)},PayrollStatement:{findOne:async q=>(calls.push(q.where),assert.ok(!q.attributes.includes('amount')),{id:6,salaryMonth:'2026-11',status:'verified',publicationStatus})}})
 return {service,calls,Op}
}
test('employee overview is owner-only for admin and restricts published payroll and planned sessions',async()=>{
 const {service,calls,Op}=fixture(); const result=await service.summary(admin,'2026-12-04',7)
 assert.deepEqual(calls[0],{UserId:4});assert.ok(calls.slice(1).every(w=>w.TeacherId===9));assert.deepEqual(calls[2].status,['scheduled','completed']);assert.deepEqual(calls[5].publicationStatus[Op.in],['legacy','published']);assert.equal(result.shiftText,'13:00-15:00');assert.equal(result.leaves,2);assert.equal(result.corrections,1);assert.equal(result.sessions[0].start,'2026-12-04 14:00');assert.equal(result.latest.href,'/cramschool/teachers/payroll/6')
 assert.equal((await fixture('pending').service.summary(admin,'2026-12-04',7)).latest,null)
 assert.equal((await fixture('legacy',8).service.summary(admin,'2026-12-04',7)).shiftText,'班次與制度待核對')
 const blocked=fixture();assert.equal(await blocked.service.summary({...admin,isActive:false},'2026-12-04',7),null);assert.equal(blocked.calls.length,0)
})
test('employee landing passes authenticated viewer and effective policy to personal overview, not query teacher id',async()=>{
 const c=createWorkspacePeopleController({Teacher:{findOne:async()=>({id:9,status:1})},TeacherWorkPolicy:{findAll:async()=>[{id:7,mode:'fixed',effectiveOn:'2026-12-01'}]},today:()=> '2026-12-04',personalOverview:async(v,d,p)=>(assert.equal(v,admin),assert.equal(d,'2026-12-04'),assert.equal(p,7),{leaves:1})})
 const r={set(){},render(view,data){this.data=data}};await c.employee({user:admin,query:{teacherId:100}},r);assert.equal(r.data.overview.leaves,1)
})
