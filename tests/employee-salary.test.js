const test=require('node:test'),assert=require('node:assert/strict')
const {createSalaryAgreementService}=require('../services/salaryAgreementService')
const {presentEmployeeSalary}=require('../services/employeeSalaryPresentation')
const {createEmployeeSalaryController}=require('../controllers/employeeSalaryController')
const admin={id:1,isActive:true,isAdmin:true,sessionVersion:2}
const row=(id,scope,kind,rate,effectiveOn,isActive=true,CourseId=null)=>({id,scope,kind,rate,effectiveOn,isActive,CourseId})
test('scoped salary list revalidates administrator and queries only selected employee',async()=>{
 const calls=[],tx={};const service=createSalaryAgreementService({sequelize:{transaction:fn=>fn(tx)},User:{findByPk:async()=>admin},Teacher:{findByPk:async(id)=>({id,name:'A'})},Course:{findAll:async()=>[]},SalaryAgreement:{findAll:async opts=>(calls.push(opts),[]) }},()=>new Date('2026-12-04T00:00:00Z'))
 assert.equal(await service.forTeacher({...admin,isAdmin:false},7),null)
 assert.equal(await service.forTeacher({...admin,sessionVersion:1},7),null)
 assert.equal(calls.length,0)
 const result=await service.forTeacher(admin,7);assert.equal(result.teacher.id,7);assert.deepEqual(calls[0].where,{TeacherId:7});assert.equal(calls[0].transaction,tx)
})
test('individual view distinguishes future, retired, monthly coverage and revenue percentage',()=>{
 const result=presentEmployeeSalary({teacher:{id:1},courses:[{id:5,name:'數學'}],today:'2026-12-04',agreements:[row(1,'teaching','lesson',600,'2026-01-01'),row(2,'teaching','revenue_share',3000,'2026-02-01'),row(3,'teaching','lesson',900,'2027-01-01'),row(4,'course:5','monthly',0,'2026-03-01',true,5),row(5,'work','work_hour',200,'2026-01-01'),row(6,'work','work_hour',0,'2026-12-01',false)]})
 assert.deepEqual(result.current.map(r=>r.id),[2,4]);assert.equal(result.current[0].rateLabel,'30.00%');assert.equal(result.current[1].kindLabel,'月薪涵蓋');assert.equal(result.history[2].effectiveLabel,'尚未生效');assert.equal(result.history[5].effectiveLabel,'目前停用')
})
test('scoped write binds employee to URL, preserves validated list context, blocks non-admin',async()=>{
 let input;const c=createEmployeeSalaryController({configure:async(v,b)=>(input=b,{ok:true})});const res={req:{get:()=>''},vary(){},sendStatus(c){this.code=c},redirect(c,url){this.url=url},locals:{workspaceNav:require('../utils/workspaceNavigation').navigationFor('/admin/teachers/7/salary?navFrom=%2Fadmin%2Fteachers%3Fpage%3D2',true,'POST')}}
 await c.configure({user:{...admin,isAdmin:false},params:{teacherId:'7'},body:{TeacherId:'8'}},res);assert.equal(res.code,403);assert.equal(input,undefined)
 await c.configure({user:admin,params:{teacherId:'7'},body:{TeacherId:'8'}},res);assert.equal(input.TeacherId,'7');assert.match(res.url,/navFrom=/)
})
