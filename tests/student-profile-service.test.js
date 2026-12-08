const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const valid = { name:'王同學',sex:'男',birth:'2020-02-29',school:'尚未入學',grade:'一年級',tel:'0912345678',address:'示範地址' }
const identity = {actorId:5,actorSessionVersion:3}
function fixture({ isAdmin=true, isActive=true, sessionVersion=3, owner=true, studentStatus=1, auditFailure=false, hasHistory=false, ambiguous=false, duplicateRows=[], blockedModel=null, reentryPeriods=null, lifecycleHistory=false }={}) {
  const calls = []
  const tx = { LOCK:{UPDATE:'UPDATE'} }
  const student = { ...valid, id:1, studentNo:'S2026000001', status:studentStatus, version:4, image:null, teachingNote:null, administrativeNote:null, async update(values, options) { assert.equal(options.transaction,tx); calls.push(['update',values]); Object.assign(this,values) }, async destroy(options){assert.equal(options.transaction,tx);calls.push(['destroy'])} }
  const sequelize = { options:{timezone:'+00:00'}, async transaction(fn) { calls.push(['transaction']); const snapshot={...student};try{return await fn(tx)}catch(e){Object.assign(student,snapshot);calls.push(['rollback']);throw e} } }
  const Student = {
    async findAll(q) { assert.equal(q.transaction,tx); assert.equal(q.lock,tx.LOCK.UPDATE); return duplicateRows },
    async findByPk(id, options) { assert.equal(id,1); assert.equal(options.transaction,tx); assert.equal(options.lock,tx.LOCK.UPDATE); return student },
    async create(values, options) { assert.equal(options.transaction,tx); calls.push(['create',values]); return {id:2,...values} }
  }
  const User = { async findByPk(id,q){assert.equal(q.transaction,tx);assert.equal(q.lock,tx.LOCK.UPDATE);calls.push(['actor']);return {id,isActive,isAdmin,sessionVersion}} }
  const AuditLog = { async findOne(q){assert.equal(q.where.entityType,'Student');assert.equal(q.where.entityId,1);assert.deepEqual(q.where.action,['departure','reentry']);return lifecycleHistory?{id:123}:null}, async create(values,q){assert.equal(q.transaction,tx);calls.push(['audit',values]);if(auditFailure)throw Error('audit failed')} }
  const Teacher={async findAll(q){assert.equal(q.transaction,tx);assert.equal(q.lock,tx.LOCK.UPDATE);return[{id:7}]}}
  const Course={async findAll(q){assert.equal(q.transaction,tx);assert.equal(q.lock,tx.LOCK.UPDATE);assert.deepEqual(q.where,{TeacherId:7,isActive:true});return owner?[{id:9}]:[]}}
  const period={id:11,StudentId:1,CourseId:9,status:'active',startsOn:'2020-01-01',endsOn:null}
  const Enrollment={async findAll(q){assert.equal(q.transaction,tx);assert.equal(q.lock,tx.LOCK.UPDATE);return reentryPeriods??(ambiguous?[period,{...period,id:12}]:[period])},async findOne(){return hasHistory?{id:11}:null},async update(v,q){assert.equal(q.transaction,tx);calls.push(['end',v])}}
  const file=require.resolve('../services/studentService'), original=Module._load
  const guard = model => ({findOne:async()=>blockedModel===model?{id:99}:null})
  const deps={
    '../models':{ Student, sequelize, User, AuditLog, Teacher, Course, Enrollment, TuitionBill:guard('TuitionBill'),Attend:guard('Attend'),LegacyTuition:guard('LegacyTuition'),SessionEnrollmentGrant:guard('SessionEnrollmentGrant'),MakeupAttempt:guard('MakeupAttempt'),TuitionCourseClaim:guard('TuitionCourseClaim'),TuitionPaymentGroup:guard('TuitionPaymentGroup') },
    sequelize:{ Op:{or:Symbol('or'),gt:Symbol('gt')} },
    '../utils/scheduleWriteLock':{ lockScheduleWrites:async(s,t)=>{ assert.equal(s,sequelize);assert.equal(t,tx);calls.push(['lock']) } },
    './profileImageService':{discardUnusedProfileImage:async()=>{}},
    './referenceNumberService':{allocateStudentNo:async t=>{assert.equal(t,tx);return 'S2026000001'},ReferenceNumberExhaustedError:class extends Error{}}
  }
  delete require.cache[file]
  Module._load=function(request,parent,...rest){if(parent?.filename===file&&Object.hasOwn(deps,request))return deps[request];return original.call(this,request,parent,...rest)}
  try { return {service:require(file),student,calls} } finally { Module._load=original;delete require.cache[file] }
}
test('create rejects invalid profile before transaction and always sets active status',async()=>{
 const {service,calls}=fixture()
 assert.equal((await service.createStudent({...valid,name:' '},identity)).reason,'INVALID_PROFILE')
 assert.equal((await service.createStudent({...valid,status:2},identity)).reason,'INVALID_STATUS')
 assert.deepEqual(calls,[])
 assert.equal((await service.createStudent({...valid,studentNo:'fake',version:999,administrativeNote:'admin private'},identity)).created,true)
 const values=calls.find(c=>c[0]==='create')[1];assert.equal(values.studentNo,'S2026000001');assert.equal(values.status,1);assert.equal(values.version,undefined);assert.equal(values.administrativeNote,'admin private')
 const audit=calls.find(c=>c[0]==='audit')[1];assert.equal(audit.actorId,5);assert.equal(audit.action,'create');assert.equal(audit.after.administrativeNote,'set');assert.ok(!JSON.stringify(audit).includes('admin private'));assert.ok(!JSON.stringify(audit).includes(valid.tel))
})
test('update compares version under row lock, rejects stale writes and increments only on change',async()=>{
 const {service,student,calls}=fixture()
 assert.equal((await service.updateStudent(1,{...valid,version:3},identity)).reason,'STALE_VERSION')
 assert.deepEqual(calls,[['transaction'],['lock'],['actor']]);assert.equal(student.version,4)
 assert.equal((await service.updateStudent(1,{...valid,version:4,tel:[]},identity)).reason,'INVALID_PROFILE')
 assert.equal((await service.updateStudent(1,{...valid,version:4},identity)).updated,true)
 assert.equal(student.version,4);assert.ok(!calls.some(c=>c[0]==='audit'))
 assert.equal((await service.updateStudent(1,{...valid,name:'王小明',version:4},identity)).updated,true)
 assert.equal(student.version,5)
 assert.equal((await service.updateStudent(1,{...valid,version:4},identity)).reason,'STALE_VERSION')
 assert.equal(student.name,'王小明');assert.equal(calls.filter(c=>c[0]==='audit').length,1)
})
test('admin create/update/delete reject revoked, non-admin or absent actor identity',async()=>{
 for(const options of [{isAdmin:false},{isActive:false},{sessionVersion:4}]){
  const {service,calls}=fixture(options)
  assert.equal((await service.createStudent(valid,identity)).reason,'FORBIDDEN')
  assert.equal((await service.updateStudent(1,{...valid,version:4},identity)).reason,'FORBIDDEN')
  assert.equal((await service.deleteStudent(1,identity,'誤建',4)).reason,'FORBIDDEN')
  assert.ok(!calls.some(c=>['create','update','destroy','audit'].includes(c[0])))
 }
 const {service}=fixture();assert.equal((await service.createStudent(valid)).reason,'FORBIDDEN')
})
test('owner may edit note only, substitute/unrelated/ambiguous/left student denied',async()=>{
 const {service,student,calls}=fixture({isAdmin:false})
 assert.equal((await service.updateTeachingNote(1,{teachingNote:'  教學內容  ',version:4},identity)).updated,true)
 assert.equal(student.teachingNote,'教學內容');assert.equal(student.version,5);assert.equal(student.administrativeNote,null)
 const audit=calls.find(c=>c[0]==='audit')[1];assert.equal(audit.action,'update_teaching_note');assert.equal(audit.before.teachingNote,'empty');assert.equal(audit.after.teachingNote,'set');assert.ok(!JSON.stringify(audit).includes('教學內容'))
 assert.equal((await service.updateTeachingNote(1,{teachingNote:'old',version:4},identity)).reason,'STALE_VERSION')
 assert.equal((await service.updateTeachingNote(1,{teachingNote:'new',version:5,tel:'000'},identity)).reason,'INVALID_PROFILE')
 for(const options of [{owner:false},{ambiguous:true},{studentStatus:2},{isActive:false},{sessionVersion:4}]){
  const f=fixture({isAdmin:false,...options});assert.equal((await f.service.updateTeachingNote(1,{teachingNote:'attempt',version:4},identity)).reason,'FORBIDDEN');assert.equal(f.student.teachingNote,null)
 }
})
test('notes reject invalid types and long text, no-op does not audit or increment',async()=>{
 const {service,student,calls}=fixture({isAdmin:false})
 for(const teachingNote of [[], 'a'.repeat(2001), 'a\u0000b', undefined])assert.equal((await service.updateTeachingNote(1,{teachingNote,version:4},identity)).reason,'INVALID_PROFILE')
 assert.equal((await service.updateTeachingNote(1,{teachingNote:' ',version:4},identity)).changed,false);assert.equal(student.version,4);assert.ok(!calls.some(c=>c[0]==='audit'))
})
test('profile update cannot change lifecycle even with a reason; left correction requires reason',async()=>{
 const f=fixture();assert.equal((await f.service.updateStudent(1,{...valid,status:2,version:4,reason:'家庭因素'},identity)).reason,'LIFECYCLE_REQUIRED');assert.equal(f.student.status,1);assert.deepEqual(f.calls,[])
 const left=fixture({studentStatus:2});assert.equal((await left.service.updateStudent(1,{...valid,version:4},identity)).changed,false)
 assert.equal((await left.service.updateStudent(1,{...valid,version:4,tel:'0222222222'},identity)).reason,'REASON_REQUIRED')
 assert.equal((await left.service.updateStudent(1,{...valid,version:4,tel:'0222222222',reason:'更正資料'},identity)).updated,true)
 assert.equal(left.student.status,2);assert.ok(!left.calls.some(c=>c[0]==='end'))
})
test('reentry requires explicit confirmation and reason, retains identity and never restores enrollment',async()=>{
 const f=fixture({studentStatus:2,reentryPeriods:[{id:11,StudentId:1,CourseId:9,status:'ended',startsOn:'2020-01-01',endsOn:'2020-12-31'}]})
 assert.equal((await f.service.reactivateStudent(1,{version:4,reason:'重返',confirm:false},identity)).reason,'CONFIRMATION_REQUIRED')
 assert.equal((await f.service.reactivateStudent(1,{version:3,reason:'重返',confirm:true},identity)).reason,'STALE_VERSION')
 assert.equal((await f.service.reactivateStudent(1,{version:4,reason:'重返',confirm:true},identity)).updated,true)
 assert.equal(f.student.status,1);assert.equal(f.student.version,5);assert.equal(f.student.studentNo,'S2026000001');assert.ok(!f.calls.some(c=>c[0]==='end'||c[0]==='create'));assert.equal(f.calls.find(c=>c[0]==='audit')[1].action,'reentry')
 assert.equal((await f.service.reactivateStudent(1,{version:5,reason:'重返',confirm:true},identity)).reason,'INVALID_STATUS')
})
test('reentry rejects active or corrupt historical periods and revoked actors',async()=>{
 for(const opts of [{},{reentryPeriods:[{status:'ended',startsOn:'bad'}]}]){
  const f=fixture({studentStatus:2,...opts});assert.equal((await f.service.reactivateStudent(1,{version:4,reason:'重返',confirm:true},identity)).reason,'ENROLLMENT_REVIEW');assert.equal(f.student.status,2)
 }
 const f=fixture({studentStatus:2,isAdmin:false,reentryPeriods:[]});assert.equal((await f.service.reactivateStudent(1,{version:4,reason:'重返',confirm:true},identity)).reason,'FORBIDDEN')
})
test('delete requires reason, preserves existing history guards and audits minimal identifiers',async()=>{
 const f=fixture();assert.equal((await f.service.deleteStudent(1,identity,'')).reason,'REASON_REQUIRED');assert.deepEqual(f.calls,[])
 assert.equal((await f.service.deleteStudent(1,identity,'誤建',4)).deleted,true);const audit=f.calls.find(c=>c[0]==='audit')[1];assert.equal(audit.action,'delete');assert.deepEqual(audit.before,{status:1,studentNo:'S2026000001'})
 const h=fixture({hasHistory:true});assert.equal((await h.service.deleteStudent(1,identity,'誤建',4)).reason,'HAS_ENROLLMENTS');assert.ok(!h.calls.some(c=>c[0]==='destroy'||c[0]==='audit'))
})
test('audit failure propagates out of the transaction (fixture rollback; real DB still required)',async()=>{
 const {service,student,calls}=fixture({auditFailure:true})
 await assert.rejects(service.updateStudent(1,{...valid,version:4,name:'changed'},identity),/audit failed/)
 assert.equal(student.name,valid.name);assert.equal(student.version,4);assert.ok(calls.some(c=>c[0]==='rollback'))
})

test('duplicate warning includes left students and confirmation is tied to latest candidates and profile',async()=>{
 const rows=[{id:3,studentNo:'S2026000003',name:'王同學',birth:valid.birth,tel:'0900000000',grade:'一年級',status:2}]
 const {service,calls}=fixture({duplicateRows:rows})
 const first=await service.createStudent(valid,identity);assert.equal(first.reason,'POSSIBLE_DUPLICATE');assert.equal(first.candidates[0].status,2);assert.equal(first.candidates[0].tel,undefined);assert.ok(!calls.some(c=>c[0]==='create'))
 assert.equal((await service.createStudent({...valid,duplicateConfirmation:first.token,address:'new'},identity)).reason,'POSSIBLE_DUPLICATE')
 rows.push({...rows[0],id:4});assert.equal((await service.createStudent({...valid,duplicateConfirmation:first.token},identity)).reason,'POSSIBLE_DUPLICATE')
 const next=await service.createStudent(valid,identity);assert.equal((await service.createStudent({...valid,duplicateConfirmation:next.token},identity)).created,true)
})

test('all additional direct student history references block deletion',async()=>{
 for(const [model,reason] of [['SessionEnrollmentGrant','HAS_SESSION_GRANTS'],['MakeupAttempt','HAS_MAKEUP_ATTEMPTS'],['TuitionCourseClaim','HAS_COURSE_CLAIMS'],['TuitionPaymentGroup','HAS_PAYMENT_GROUPS']]){
  const f=fixture({blockedModel:model});assert.equal((await f.service.deleteStudent(1,identity,'誤建',4)).reason,reason);assert.ok(!f.calls.some(c=>c[0]==='destroy'))
 }
})
test('delete rejects stale preview; removal clears photo and increments version',async()=>{
 const f=fixture();assert.equal((await f.service.deleteStudent(1,identity,'誤建',3)).reason,'STALE_VERSION');assert.ok(!f.calls.some(c=>c[0]==='destroy'))
 f.student.image='/upload/1234567812344abc812312345678abcd.jpg';assert.equal((await f.service.updateStudent(1,{...valid,version:4,image:null},identity)).updated,true);assert.equal(f.student.image,null);assert.equal(f.student.version,5)
})

test('duplicate confirmation expires if birthday changes while matching reason stays unchanged',async()=>{
 const rows=[{id:3,studentNo:'S2026000003',name:'王同學',birth:'2020-01-01',tel:'0900000000',grade:'一年級',status:1,version:1}]
 const {service,calls}=fixture({duplicateRows:rows})
 const first=await service.createStudent(valid,identity);assert.equal(first.reason,'POSSIBLE_DUPLICATE')
 rows[0].birth='2020-01-02'
 const next=await service.createStudent({...valid,duplicateConfirmation:first.token},identity)
 assert.equal(next.reason,'POSSIBLE_DUPLICATE');assert.equal(next.candidates[0].match,first.candidates[0].match);assert.notEqual(next.token,first.token)
 assert.equal(next.candidates[0].birth,undefined);assert.ok(!calls.some(c=>c[0]==='create'))
 rows[0].version++
 assert.equal((await service.createStudent({...valid,duplicateConfirmation:next.token},identity)).reason,'POSSIBLE_DUPLICATE')
})
test('formal lifecycle history and non-active status block permanent deletion even without business rows',async()=>{
 for(const opts of [{lifecycleHistory:true},{studentStatus:2},{studentStatus:9}]){
  const f=fixture(opts);assert.equal((await f.service.deleteStudent(1,identity,'誤建',4)).reason,'HAS_LIFECYCLE_HISTORY');assert.ok(!f.calls.some(c=>c[0]==='destroy'))
 }
})
