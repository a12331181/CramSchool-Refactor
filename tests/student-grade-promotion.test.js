const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const {currentSchoolYear,promotionFor,parsePromotionSelection} = require('../services/studentGradePromotionRules')
const migration = require('../migrations/20261205010100-add-student-grade-promotion-year')
const now = new Date('2026-12-05T00:00:00+08:00')
const base = {id:1,studentNo:'S2026000001',name:'示範',grade:'六年級',status:1,version:4,lastGradePromotionSchoolYear:null}
test('school year rolls over on August 1 Taipei time',()=>{
 assert.equal(currentSchoolYear(new Date('2026-07-31T15:59:59Z')),114);assert.equal(currentSchoolYear(new Date('2026-07-31T16:00:00Z')),115)
})
test('grade promotion handles legacy and current labels, excludes left, high school graduates and repeats',()=>{
 for(const [from,to] of [['幼兒園大班','一年級'],['六年級','七年級'],['國小六年級','七年級'],['九年級','高中一年級'],['高中二年級','高中三年級']])assert.equal(promotionFor({...base,grade:from},115).nextGrade,to)
 for(const override of [{grade:'高中三年級'},{grade:'其他'},{grade:'invalid'},{status:2},{lastGradePromotionSchoolYear:115},{lastGradePromotionSchoolYear:116}])assert.equal(promotionFor({...base,...override},115),null)
 assert.ok(promotionFor({...base,lastGradePromotionSchoolYear:114},115))
})
test('selection rejects malformed, duplicate and oversized rows',()=>{
 assert.deepEqual([...parsePromotionSelection(['1:4','2:0'])],[[1,4],[2,0]])
 for(const v of [[],undefined,'1:-1','0:1',['1:4','1:5'],{},Array(501).fill('1:4')])assert.equal(parsePromotionSelection(v),null)
})
function fixture({admin=true,failAudit=false}={}){
 const calls=[],tx={LOCK:{UPDATE:'UPDATE'}}, rows=[{...base},{...base,id:2,grade:'幼兒園大班'}].map(row=>({...row,async update(v,q){assert.equal(q.transaction,tx);Object.assign(this,v);calls.push(['update',this.id])}}))
 const sequelize={async transaction(fn){const snapshots=rows.map(r=>({...r}));try{return await fn(tx)}catch(e){rows.forEach((r,i)=>Object.assign(r,snapshots[i]));throw e}}}
 const Student={async count(q){assert.equal(q.where.status,2);return 3},async findAll(q){if(q.transaction){assert.equal(q.lock,tx.LOCK.UPDATE);return rows.filter(r=>q.where.id.includes(r.id))}return rows}}
 const AuditLog={async create(v,q){assert.equal(q.transaction,tx);calls.push(['audit',v]);if(failAudit)throw Error('audit failed')}}
 const file=require.resolve('../services/studentGradePromotionService'), old=Module._load
 const deps={'../models':{Student,User:{},AuditLog,sequelize},'../utils/scheduleWriteLock':{lockScheduleWrites:async()=>calls.push(['lock'])},'./studentWriteAccess':{lockStudentActor:async()=>({id:5,isActive:true,isAdmin:admin})}}
 delete require.cache[file];Module._load=function(request,parent,...rest){return parent?.filename===file&&Object.hasOwn(deps,request)?deps[request]:old.call(this,request,parent,...rest)}
 try{return{service:require(file),rows,calls}}finally{Module._load=old;delete require.cache[file]}
}
test('promotion is selected, version-checked, auditable and cannot repeat in same year',async()=>{
 const f=fixture(), p=await f.service.previewGradePromotion(now);assert.equal(p.year,115);assert.equal(p.candidates.length,2);assert.equal(p.candidateCount,2);assert.equal(p.leftCount,3);assert.equal(p.alreadyPromoted,0);assert.equal(p.otherExcluded,0);assert.equal(p.batchLimit,500);assert.equal(p.hasUnrecorded,true)
 const result=await f.service.promoteGrades({year:'115',selected:'1:4'}, {}, now);assert.equal(result.count,1);assert.equal(f.rows[0].grade,'七年級');assert.equal(f.rows[0].version,5);assert.equal(f.rows[0].lastGradePromotionSchoolYear,115);assert.equal(f.rows[1].version,4)
 assert.equal(f.calls.find(c=>c[0]==='audit')[1].after.batchId,result.batchId)
 const next=await f.service.previewGradePromotion(now);assert.equal(next.alreadyPromoted,1);assert.equal(next.candidateCount,1)
 assert.equal((await f.service.promoteGrades({year:'115',selected:'1:5'}, {}, now)).reason,'STALE_PREVIEW')
 assert.equal((await f.service.promoteGrades({year:'115',selected:'2:4'}, {}, now)).count,1)
})
test('stale, invalid school year and revoked admin never partially update; audit failure rolls back fixture',async()=>{
 for(const [options,selection,reason] of [[{},['1:4','2:3'],'STALE_PREVIEW'],[{admin:false},['1:4','2:4'],'FORBIDDEN']]){
  const f=fixture(options);assert.equal((await f.service.promoteGrades({year:'115',selected:selection},{},now)).reason,reason);assert.ok(!f.calls.some(c=>c[0]==='update'))
 }
 const f=fixture({failAudit:true});await assert.rejects(f.service.promoteGrades({year:'115',selected:['1:4','2:4']},{},now),/audit failed/);assert.equal(f.rows[0].version,4);assert.equal(f.rows[0].lastGradePromotionSchoolYear,null)
 assert.equal((await f.service.promoteGrades({year:'116',selected:'1:4'},{},now)).reason,'INVALID_SELECTION')
})
test('grade promotion migration adds and drops only its new column',async()=>{
 const sql=[];const q={sequelize:{query:async s=>sql.push(s)}};await migration.up(q);await migration.down(q);assert.deepEqual(sql,['ALTER TABLE Students ADD COLUMN lastGradePromotionSchoolYear SMALLINT UNSIGNED NULL','ALTER TABLE Students DROP COLUMN lastGradePromotionSchoolYear'])
})
