const test = require('node:test')
const assert = require('node:assert/strict')
const { metadata,present,matchingIds } = require('../services/employeeDirectoryMetadata')
const row=(scope,kind,effectiveOn,isActive=true,TeacherId=1)=>({TeacherId,scope,kind,effectiveOn,isActive})
test('effective salary tags choose latest version per scope; no retired version revival or future activation',()=>{
 const m=metadata([row('teaching','lesson','2026-01-01'),row('teaching','revenue_share','2026-10-01'),row('teaching','teaching_hour','2027-01-01'),row('monthly','monthly','2026-01-01'),row('work','work_hour','2026-01-01'),row('work','work_hour','2026-11-01',false),row('course:3','monthly','2026-11-01'),row('course:4','lesson','2026-11-01')],[{TeacherId:1,effectiveOn:'2026-01-01',mode:'fixed'},{TeacherId:1,effectiveOn:'2026-12-01',mode:'teaching_only'},{TeacherId:1,effectiveOn:'2027-01-01',mode:'flexible'}],'2026-12-04')
 assert.deepEqual(present(m.get(1)),{payKinds:['monthly','lesson','revenue_share','monthly_coverage'],payTags:['固定月薪','堂薪','學費分潤','月薪涵蓋'],workMode:'僅授課'})
 assert.deepEqual(matchingIds(m,'revenue_share','teaching_only'),[1]);assert.deepEqual(matchingIds(m,'work_hour','teaching_only'),[])
})
test('missing or future-only metadata does not infer employment policy or pay',()=>{
 const m=metadata([row('teaching','lesson','2027-01-01',true,2)],[],'2026-12-04')
 assert.deepEqual(present(m.get(2)),present());assert.equal(present().workMode,'尚未設定')
})
