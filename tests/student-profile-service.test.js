const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const valid = { name:'王同學',sex:'男',birth:'2020-02-29',school:'尚未入學',grade:'一年級',tel:'0912345678',address:'示範地址' }
function fixture() {
  const calls = []
  const tx = { LOCK:{UPDATE:'UPDATE'} }
  const student = { ...valid, id:1, status:1, version:4, image:null, async update(values, options) { assert.equal(options.transaction,tx); calls.push(['update',values]); Object.assign(this,values) } }
  const sequelize = { async transaction(fn) { calls.push(['transaction']); return fn(tx) } }
  const Student = {
    async findByPk(id, options) { assert.equal(id,1); assert.equal(options.transaction,tx); assert.equal(options.lock,tx.LOCK.UPDATE); return student },
    async create(values, options) { assert.equal(options.transaction,tx); calls.push(['create',values]); return {id:2,...values} }
  }
  const file=require.resolve('../services/studentService'), original=Module._load
  const deps={
    '../models':{ Student, sequelize },
    sequelize:{ Op:{} },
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
 assert.equal((await service.createStudent({...valid,name:' '})).reason,'INVALID_PROFILE')
 assert.equal((await service.createStudent({...valid,status:2})).reason,'INVALID_STATUS')
 assert.deepEqual(calls,[])
 assert.equal((await service.createStudent({...valid,studentNo:'fake',version:999,administrativeNote:'not yet editable'})).created,true)
 const values=calls.find(c=>c[0]==='create')[1];assert.equal(values.studentNo,'S2026000001');assert.equal(values.status,1);assert.equal(values.version,undefined);assert.equal(values.administrativeNote,undefined)
})
test('update compares version under row lock, rejects stale writes and increments only on change',async()=>{
 const {service,student,calls}=fixture()
 assert.equal((await service.updateStudent(1,{...valid,status:1,version:3})).reason,'STALE_VERSION')
 assert.deepEqual(calls,[['transaction'],['lock']]);assert.equal(student.version,4)
 assert.equal((await service.updateStudent(1,{...valid,status:1,version:4,tel:[]})).reason,'INVALID_PROFILE')
 assert.equal((await service.updateStudent(1,{...valid,status:1,version:4})).updated,true)
 assert.equal(student.version,4)
 assert.equal((await service.updateStudent(1,{...valid,name:'王小明',status:1,version:4})).updated,true)
 assert.equal(student.version,5)
 assert.equal((await service.updateStudent(1,{...valid,status:1,version:4})).reason,'STALE_VERSION')
 assert.equal(student.name,'王小明')
})
