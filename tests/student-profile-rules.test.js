const test=require('node:test')
const assert=require('node:assert/strict')
const { normalizeStudentProfile, STUDENT_GRADE_OPTIONS, readStudentVersion, studentGradeLabel }=require('../services/studentProfileRules')
const now=new Date('2026-12-04T16:00:00Z')
const valid={name:' 王同學 ',sex:'男',birth:'2020-02-29',school:'尚未入學',grade:'國中一年級',tel:'0912345678',address:'示範地址'}
test('valid profile normalizes whitespace and preserves legacy grade values',()=>{
 const r=normalizeStudentProfile(valid,{now});assert.deepEqual(r.invalid,[]);assert.equal(r.values.name,'王同學');assert.equal(r.values.grade,'七年級');assert.equal(r.values.tel,'0912345678')
 assert.equal(STUDENT_GRADE_OPTIONS.length,16)
})
test('required values, dates, types and legal options are validated',()=>{
 for(const [key,value] of [['name',' '],['name','a'.repeat(51)],['sex',''],['birth','2026-12-06'],['birth','2026-02-29'],['grade','unknown'],['tel',123],['tel','---'],['school',[]],['address','']]) assert.ok(normalizeStudentProfile({...valid,[key]:value},{now}).invalid.includes(key),key)
 for(const key of Object.keys(valid)){const input={...valid};delete input[key];assert.ok(normalizeStudentProfile(input,{now}).invalid.includes(key))}
 assert.deepEqual(normalizeStudentProfile({...valid,birth:'2026-12-05'},{now}).invalid,[])
})
test('legacy partial edit validates only submitted profile fields and never passes extra keys',()=>{
 assert.deepEqual(normalizeStudentProfile({name:'王',status:2,studentNo:'fake',version:10},{partial:true,now}),{values:{name:'王'},invalid:[]})
})
test('student version is strict unsigned decimal and leaves room for increment',()=>{
 for(const v of [undefined,0,[],['0'],'-1','01','1.0','4294967295','4294967296','1e2',' 1'])assert.ok(Number.isNaN(readStudentVersion(v)))
 assert.equal(readStudentVersion('0'),0);assert.equal(readStudentVersion('4294967294'),4294967294)
})

test('grade display uses canonical labels without rewriting stored values; invalid grades are visible for review',()=>{
 for(const [value,label] of [['七年級','國中一年級'],['國中一年級','國中一年級'],['一年級','國小一年級'],['幼兒園大班','幼兒園大班'],['unknown','unknown（待核對）'],[null,'待核對']])assert.equal(studentGradeLabel(value),label)
})
