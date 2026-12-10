const test=require('node:test'),assert=require('node:assert/strict')
const {createSchoolPendingService}=require('../services/schoolPendingService')
function fixture(teachers=[{id:7}]){
 const calls=[]
 const service=createSchoolPendingService({Teacher:{findAll:async q=>{assert.equal(q.where.UserId,4);return teachers}},TuitionBill:{count:async q=>{calls.push(['bill',q]);return 2}},sequelize:{query:async(sql,q)=>{calls.push([sql,q]);return [sql.includes('GROUP BY category')?[{category:'unreviewed',total:1},{category:'scheduled',total:1},{category:'review',total:2}]:sql.startsWith('SELECT COUNT')?[{total:1}]:[{id:9,CourseId:3,startAt:new Date('2026-11-01T01:00Z'),courseName:'班級'}]]}}},()=>new Date('2026-12-02T00:00Z'))
 return {calls,service}
}
test('teacher pending tasks scope actual teacher, span earlier dates, and omit school billing and absence data',async()=>{
 const f=fixture(),data=await f.service.summary({id:4,isActive:true,isAdmin:false})
 assert.equal(data.uncompleted,1);assert.equal(data.withoutDiary,1);assert.equal(data.sessions[0].time,'2026-11-01 09:00');assert.equal(data.draftBills,undefined);assert.equal(f.calls.length,4)
 for(const [sql,q] of f.calls){assert.match(sql,/c.TeacherId=:teacherId/);assert.match(sql,/c.endAt<=:now/);assert.equal(q.replacements.teacherId,7);assert.doesNotMatch(sql,/TuitionBill|TuitionLeaveReview|MakeupLessons/)}
 const g=fixture([]);assert.equal(await g.service.summary({id:4,isActive:true}),null);assert.deepEqual(g.calls,[])
})
test('admin pending includes cross-month decisions and excludes approved current-version deferred credits',async()=>{
 const f=fixture(),data=await f.service.summary({id:4,isActive:true,isAdmin:true})
 assert.equal(data.draftBills,2);assert.equal(data.absenceDecisions,1);assert.equal(data.makeupPending,1);assert.equal(data.compensationReview,2)
 assert.ok(f.calls.some(([sql])=>sql.includes('r.attendVersion=`Attend`.version')&&sql.includes('MAX(r2.id)')))
 assert.ok(f.calls.slice(0,4).every(([sql])=>!sql.includes('c.TeacherId=:teacherId')))
 const g=fixture();assert.equal(await g.service.summary({id:4,isActive:false,isAdmin:true}),null);assert.deepEqual(g.calls,[])
})
