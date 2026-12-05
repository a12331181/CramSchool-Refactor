const test=require('node:test'), assert=require('node:assert/strict')
const {studentAccess,projectStudent}=require('../policies/studentAccess')
test('owner rights must be tied to this student and optional course',()=>{
 const scope={pairs:[{StudentId:1,CourseId:2,access:'owner'},{StudentId:3,CourseId:2,access:'session'},{StudentId:1,CourseId:4,access:'session'}]}
 assert.equal(studentAccess(scope,1),'owner');assert.equal(studentAccess(scope,1,4),'session');assert.equal(studentAccess(scope,3),'session');assert.equal(studentAccess(scope,9),null)
 const row={id:3,name:'student',school:'school',tel:'secret',sex:'男',birth:'secret',address:'secret',teachingNote:'note',administrativeNote:'secret',version:1}
 assert.deepEqual(projectStudent(row,'session'),{id:3,name:'student',teachingNote:'note'})
 assert.deepEqual(projectStudent(row,'owner'),{id:3,name:'student',school:'school',tel:'secret',teachingNote:'note',version:1})
 assert.deepEqual(projectStudent(row,null),{})
})
