const {runWriteTransaction}=require('../utils/writeTransaction')
const {lockScheduleWrites}=require('../utils/scheduleWriteLock')
const {isEnabled,isEffectiveAdmin,readReason}=require('../utils/accountLifecycle')
const {getTaipeiDate}=require('../utils/date')
const {id,int,month,ok,fail,MAX}=require('./expenseRules')
const {PUBLICATION,isPublished,canPublish,payrollSummary}=require('./payrollPublicationRules')
const {payrollState}=require('./payrollLedgerRules')
const {digest,makeBasis,historicalDifferences,verifyInput,previousMonth}=require('./payrollStatementRules')
function createPayrollStatementService(db,fixedService,revenueService,now=()=>new Date()){
 const {sequelize,User,Teacher,SalaryAgreement,PayrollStatement,PayrollReview,AuditLog,Op}=db
 const closed=m=>month(m)&&m<getTaipeiDate(now()).slice(0,7)
 async function liveViewer(viewer,transaction,lock){if(!isEnabled(viewer)||!Number.isSafeInteger(viewer.id)||!Number.isInteger(viewer.sessionVersion))return null;const u=await User.findByPk(viewer.id,{transaction,...(lock?{lock}:{}),attributes:['id','isActive','isAdmin','sessionVersion','userNo']});return isEnabled(u)&&u.sessionVersion===viewer.sessionVersion?u:null}
 async function write(viewer,work){return runWriteTransaction(sequelize,{},async transaction=>{await lockScheduleWrites(sequelize,transaction);const locked={transaction,lock:transaction.LOCK.UPDATE},user=await liveViewer(viewer,transaction,locked.lock);return isEffectiveAdmin(user)?work({transaction,locked,user}):fail('FORBIDDEN')})}
 async function teacherInfo(t,transaction){const user=await User.findByPk(t.UserId,{transaction,raw:true,attributes:['id','userNo']});return {id:t.id,name:t.name,number:user?.userNo??null}}
 async function readBasis(teacher,m,transaction,preloadedRevenue=null){
  const info=await teacherInfo(teacher,transaction),allRevenue=preloadedRevenue??await revenueService.read(transaction),fixed=await fixedService.readFixed(teacher.id,m,transaction),revenue=revenueService.forTeacher(allRevenue,teacher.id,m),prior=await PayrollStatement.findAll({transaction,raw:true,where:{TeacherId:teacher.id,status:'verified',salaryMonth:{[Op.lt]:m}},order:[['salaryMonth','ASC']]})
  const resolved=new Set(prior.flatMap(s=>s.snapshot?.reviewedDifferenceRefs??[])),historical=[]
  for(const p of prior){const oldFixed=await fixedService.readFixed(teacher.id,p.salaryMonth,transaction),oldRevenue=revenueService.forTeacher(allRevenue,teacher.id,p.salaryMonth),expected=makeBasis({teacher:info,month:p.salaryMonth,fixed:oldFixed,revenue:oldRevenue});for(const d of historicalDifferences(p,expected))if(!resolved.has(d.ref))historical.push(d)}
  return makeBasis({teacher:info,month:m,fixed,revenue,historical})
 }
 async function createOrRefresh(ctx,teacherId,m,expectedVersion,createOnly=false){
  const {transaction,locked}=ctx,t=await Teacher.findByPk(teacherId,locked);if(!t)return fail('NOT_FOUND')
  let row=await PayrollStatement.findOne({where:{TeacherId:teacherId,salaryMonth:m},...locked})
  if(row&&createOnly)return ok({id:row.id,replayed:true})
  if(row&&(row.status!=='draft'||row.version!==expectedVersion||row.version>=MAX)||!row&&expectedVersion!==0)return fail('STALE')
  const basis=await readBasis(t,m,transaction),sourceDigest=digest(basis),snapshot={basis};
  if(row)await row.update({snapshot,sourceDigest,version:row.version+1},{transaction});else row=await PayrollStatement.create({TeacherId:teacherId,salaryMonth:m,status:'draft',publicationStatus:PUBLICATION.PENDING,version:0,snapshot,sourceDigest,amount:null,currentAmount:null,ledgerVersion:0,verifiedBy:null,verifiedAt:null,createdAt:now()},{transaction})
  return ok({id:row.id})
 }
 async function refresh(viewer,body){const t=id(body.TeacherId),m=body.salaryMonth,v=int(body.version);if(!t||!closed(m)||!Number.isInteger(v))return fail('INVALID');return write(viewer,ctx=>createOrRefresh(ctx,t,m,v))}
 async function verify(viewer,statementId,body){const v=int(body.version);if(!statementId||!Number.isInteger(v)||!(/^[a-f0-9]{64}$/.test(body.sourceDigest??'')))return fail('INVALID');return write(viewer,async ctx=>{
  const {transaction,locked,user}=ctx,row=await PayrollStatement.findByPk(statementId,locked);if(!row||row.status!=='draft'||!closed(row.salaryMonth)||row.version!==v||v>=MAX||row.sourceDigest!==body.sourceDigest)return fail('STALE')
  const t=await Teacher.findByPk(row.TeacherId,locked);if(!t)return fail('NOT_FOUND')
  const basis=await readBasis(t,row.salaryMonth,transaction);if(digest(basis)!==row.sourceDigest||digest(row.snapshot?.basis)!==row.sourceDigest)return fail('SOURCE_CHANGED')
  const decision=verifyInput(basis,body);if(!decision.ok)return decision
  const time=now(),next={status:'verified',publicationStatus:PUBLICATION.PENDING,snapshot:decision.snapshot,amount:decision.amount,currentAmount:decision.amount,ledgerVersion:0,verifiedBy:user.id,verifiedAt:time,version:v+1}
  await PayrollReview.create({PayrollStatementId:row.id,revision:v+1,action:'verify',snapshot:decision.snapshot,sourceDigest:row.sourceDigest,actorId:user.id,reason:decision.reason,recordedAt:time},{transaction})
  await row.update(next,{transaction});await AuditLog.create({actorId:user.id,entityType:'PayrollStatement',entityId:row.id,action:'verify',before:{version:v},after:{version:v+1,amount:decision.amount,sourceDigest:row.sourceDigest},reason:decision.reason},{transaction});return ok({id:row.id})
 })}
 async function revoke(viewer,statementId,body){const v=int(body.version),reason=readReason(body.reason);if(!statementId||!Number.isInteger(v)||!reason)return fail('INVALID');return write(viewer,async ctx=>{const {transaction,locked,user}=ctx,row=await PayrollStatement.findByPk(statementId,locked);if(!row||row.status!=='verified'||row.version!==v||v>=MAX)return fail('STALE');if(!canPublish(row))return fail('PUBLICATION_LOCKED');if(db.PayrollEvent&&await db.PayrollEvent.findOne({where:{PayrollStatementId:row.id},...locked}))return fail('HAS_LEDGER_HISTORY');await PayrollReview.create({PayrollStatementId:row.id,revision:v+1,action:'revoke',snapshot:row.snapshot,sourceDigest:row.sourceDigest,actorId:user.id,reason,recordedAt:now()},{transaction});await row.update({status:'draft',publicationStatus:PUBLICATION.PENDING,snapshot:null,sourceDigest:null,amount:null,currentAmount:null,ledgerVersion:0,verifiedBy:null,verifiedAt:null,version:v+1},{transaction});await AuditLog.create({actorId:user.id,entityType:'PayrollStatement',entityId:row.id,action:'revoke',before:{version:v},after:{version:v+1},reason},{transaction});return ok({id:row.id})})}
 async function publish(viewer,statementId,body){
  const v=int(body.version),reason=readReason(body.reason);if(!statementId||!Number.isInteger(v)||!reason||body.confirmed!=='1')return fail('INVALID')
  return write(viewer,async({transaction,locked,user})=>{
   const row=await PayrollStatement.findByPk(statementId,locked)
   if(!row||!canPublish(row)||row.version!==v||!closed(row.salaryMonth))return fail('STALE')
   const events=await db.PayrollEvent.findAll({where:{PayrollStatementId:row.id},...locked,raw:true,order:[['id','ASC']]})
   if(events.length||row.ledgerVersion!==0||!payrollState(row,events,getTaipeiDate(now())).ok)return fail('PAYROLL_SNAPSHOT_REVIEW')
   // Keep the review revision stable: historical difference references include it.
   await row.update({publicationStatus:PUBLICATION.PUBLISHED},{transaction})
   await AuditLog.create({actorId:user.id,entityType:'PayrollStatement',entityId:row.id,action:'publish',before:{version:v,publicationStatus:PUBLICATION.PENDING},after:{version:v,publicationStatus:PUBLICATION.PUBLISHED,sourceDigest:row.sourceDigest},reason,occurredAt:now()},{transaction})
   return ok({id:row.id})
  })
 }
 async function summaries(rows,transaction){
  if(!rows.length)return []
  const ids=rows.filter(r=>r.status==='verified').map(r=>r.id),events=ids.length?await db.PayrollEvent.findAll({transaction,raw:true,where:{PayrollStatementId:{[Op.in]:ids}},order:[['id','ASC']]}):[],byId=new Map()
  for(const e of events){if(!byId.has(e.PayrollStatementId))byId.set(e.PayrollStatementId,[]);byId.get(e.PayrollStatementId).push(e)}
  const today=getTaipeiDate(now());return rows.map(r=>payrollSummary(r,byId.get(r.id)??[],today))
 }
 async function list(viewer,m){if(!closed(m))return null;return sequelize.transaction(async transaction=>{if(!isEffectiveAdmin(await liveViewer(viewer,transaction)))return null;const opts={transaction,raw:true},[teachers,statements]=await Promise.all([Teacher.findAll({...opts,attributes:['id','name','status'],order:[['id','ASC']]}),PayrollStatement.findAll({...opts,where:{salaryMonth:m},order:[['TeacherId','ASC']]})]);const summary=await summaries(statements,transaction),byTeacher=new Map(summary.map(s=>[s.TeacherId,s]));return {month:m,teachers:teachers.map(t=>({...t,statement:byTeacher.get(t.id)??null}))}})}
 async function detail(viewer,statementId,own=false){return sequelize.transaction(async transaction=>{const user=await liveViewer(viewer,transaction);if(!user||!own&&!isEffectiveAdmin(user))return null;const row=await PayrollStatement.findByPk(statementId,{transaction,raw:true});if(!row)return null;const t=await Teacher.findByPk(row.TeacherId,{transaction,raw:true});if(!t||own&&(t.UserId!==user.id||!isPublished(row)))return null;const history=own?[]:await PayrollReview.findAll({transaction,raw:true,where:{PayrollStatementId:row.id},order:[['revision','DESC']]});const events=await db.PayrollEvent.findAll({transaction,raw:true,where:{PayrollStatementId:row.id},order:[['id','ASC']]});const state=row.status==='verified'?payrollState(row,events,getTaipeiDate(now())):null;let liveDifferences=[],pendingRefunds=[]
  if(!own&&row.status==='verified'){
   const allRevenue=await revenueService.read(transaction),expected=await readBasis(t,row.salaryMonth,transaction,allRevenue),later=await PayrollStatement.findAll({transaction,raw:true,where:{TeacherId:t.id,status:'verified',salaryMonth:{[Op.gt]:row.salaryMonth}}}),resolved=new Set(later.flatMap(s=>s.snapshot?.reviewedDifferenceRefs??[])),laterMonths=new Set(later.map(s=>s.salaryMonth)),keys=new Set(row.snapshot?.basis?.rows?.map(r=>r.key)??[])
   liveDifferences=historicalDifferences(row,expected).filter(d=>!resolved.has(d.ref));pendingRefunds=allRevenue.rows.filter(r=>r.TeacherId===t.id&&r.month>row.salaryMonth&&r.amount<0&&keys.has(r.key)&&!laterMonths.has(r.month))
  }
  return {statement:row,history,own,events,state,liveDifferences,pendingRefunds}})}
 async function ownList(viewer){return sequelize.transaction(async transaction=>{const u=await liveViewer(viewer,transaction);if(!u)return null;const t=await Teacher.findOne({transaction,raw:true,where:{UserId:u.id},attributes:['id','name']});if(!t)return null;const statements=await PayrollStatement.findAll({transaction,raw:true,where:{TeacherId:t.id,status:'verified',publicationStatus:{[Op.in]:[PUBLICATION.LEGACY,PUBLICATION.PUBLISHED]}},order:[['salaryMonth','DESC']]});return {teacher:t,statements:await summaries(statements.filter(isPublished),transaction)}})}
 async function employeeHistory(viewer,teacherId){return sequelize.transaction(async transaction=>{
  if(!isEffectiveAdmin(await liveViewer(viewer,transaction)))return null
  const teacher=await Teacher.findByPk(teacherId,{transaction,raw:true,attributes:['id','name']});if(!teacher)return null
  const rows=await PayrollStatement.findAll({transaction,raw:true,where:{TeacherId:teacherId},order:[['salaryMonth','DESC']]})
  return {teacher,statements:await summaries(rows,transaction)}
 })}
 async function run({signal}={}){if(revenueService.backfill)await revenueService.backfill({signal});if(signal?.aborted)return;const m=previousMonth(getTaipeiDate(now())),agreements=await SalaryAgreement.findAll({where:{effectiveOn:{[Op.lt]:`${getTaipeiDate(now()).slice(0,7)}-01`}},raw:true,attributes:['TeacherId']});let failed=false;for(const teacherId of [...new Set(agreements.map(a=>a.TeacherId))].sort((a,b)=>a-b)){if(signal?.aborted)break;try{const result=await runWriteTransaction(sequelize,{},async transaction=>{await lockScheduleWrites(sequelize,transaction);return createOrRefresh({transaction,locked:{transaction,lock:transaction.LOCK.UPDATE}},teacherId,m,0,true)});if(!result.ok)failed=true}catch{failed=true}}if(failed)throw Error('Payroll draft generation requires review.')}
 return {refresh,verify,publish,revoke,list,detail,ownList,employeeHistory,run,readBasis}
}
function payrollStatementService(){return createPayrollStatementService({...require('../models'),Op:require('sequelize').Op},require('./salaryCalculationService').salaryCalculationService(),require('./salaryRevenueShareService').salaryRevenueShareService())}
module.exports={createPayrollStatementService,payrollStatementService}
