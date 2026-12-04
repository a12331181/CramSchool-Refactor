const {createExpenseService}=require('./expenseService')
const {fields}=require('./salaryAgreementRules')
const {getTaipeiDate}=require('../utils/date')
const {ok,fail}=require('./expenseRules')
function createSalaryAgreementService(db,now=()=>new Date()){
 const {sequelize,Teacher,Course,SalaryAgreement}=db,s=createExpenseService(db,now)
 async function configure(viewer,body){const f=fields(body);if(!f)return fail('INVALID');return s.write(viewer,async ctx=>{
  const {locked,transaction,user}=ctx
  if(!await Teacher.findByPk(f.TeacherId,locked)||f.CourseId!==null&&!await Course.findByPk(f.CourseId,locked))return fail('NOT_FOUND')
  const prior=await SalaryAgreement.findOne({where:{TeacherId:f.TeacherId,scope:f.scope},order:[['effectiveOn','DESC']],...locked})
  // Once established, only future versions. Initial historical configuration is explicit and audited.
  if(prior&&(f.effectiveOn<=prior.effectiveOn||f.effectiveOn<=getTaipeiDate(now())))return fail('VERSION_CONFLICT')
  const row=await SalaryAgreement.create({...f,actorId:user.id,recordedAt:now()},{transaction})
  await s.audit(ctx,'SalaryAgreement',row.id,'configure',null,row.get({plain:true}),f.reason)
  return ok({id:row.id})
 })}
 async function list(viewer){return sequelize.transaction(async transaction=>{if(!await s.admin(viewer,transaction))return null;const opts={raw:true,transaction};const [teachers,courses,agreements]=await Promise.all([Teacher.findAll({...opts,attributes:['id','name']}),Course.findAll({...opts,attributes:['id','name']}),SalaryAgreement.findAll({...opts,order:[['TeacherId','ASC'],['scope','ASC'],['effectiveOn','DESC']]})]);return {teachers,courses,agreements}})}
 async function forTeacher(viewer,teacherId){
  if(!Number.isSafeInteger(teacherId)||teacherId<1||teacherId>2147483647)return null
  return sequelize.transaction(async transaction=>{
   if(!await s.admin(viewer,transaction))return null
   const opts={raw:true,transaction},teacher=await Teacher.findByPk(teacherId,{...opts,attributes:['id','name','status']})
   if(!teacher)return null
   const [courses,agreements]=await Promise.all([Course.findAll({...opts,attributes:['id','name'],order:[['id','ASC']]}),SalaryAgreement.findAll({...opts,where:{TeacherId:teacherId},order:[['scope','ASC'],['effectiveOn','DESC']]})])
   return {teacher,courses,agreements,today:getTaipeiDate(now())}
  })
 }
 return {configure,list,forTeacher}
}
function salaryAgreementService(){return createSalaryAgreementService(require('../models'))}
module.exports={createSalaryAgreementService,salaryAgreementService}
