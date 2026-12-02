const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { COURSE_TYPES } = require('../constants/courseOptions')
const { validateDraftForIssue, computeIssuedSnapshotHash, inspectIssuedSnapshot, checkIssuedSnapshot } = require('../services/tuitionIssuedSnapshotRules')
const { buildDraftCourseFeeItems } = require('../services/tuitionDraftRules')
const { excludeIssuedCourseFees } = require('../services/tuitionChargeRules')
const course = {id:3,name:'數學',type:COURSE_TYPES.PER_LESSON}
const calendar = {id:9,enrollmentId:8,startAt:new Date('2026-12-01T08:00Z'),endAt:new Date('2026-12-01T09:00Z'),status:'scheduled'}
const preview = {ok:true,billingMonth:'2026-12',courses:[{course,quantity:1,unitPrice:500,baseAmount:500,billableCount:1,calendars:[calendar]}],reviewItems:[]}
const draft = {id:5,StudentId:2,SupplementCourseId:null,billingMonth:'2026-12',studentNameSnapshot:'學生',currency:'TWD',draftNo:'D20260000001',totalAmount:500,status:'draft',version:0}
const item = {id:6,TuitionBillId:5,...buildDraftCourseFeeItems(preview).items[0]}
const extra = {id:7,TuitionBillId:5,kind:'extra_fee',descriptionSnapshot:'教材',ExtraFeeId:3,quantity:2,unitPrice:100,amount:200,sourceSnapshot:{extraFeeId:3}}
const issued = {...draft,status:'issued',billNo:'B20260000001',issuedAt:new Date('2026-12-01T00:00:01Z')}
test('formal issue rejects malformed lines, duplicate course/extra, and amount-preserving substitutions',()=>{
  assert.deepEqual(validateDraftForIssue(draft,[item]),{ok:true})
  assert.equal(validateDraftForIssue({...draft,totalAmount:700},[item,extra]).ok,true)
  for(const malformed of [{...item,kind:'unknown'},{...item,TuitionBillId:8},{...item,quantity:2},{...item,ActiveLeaveAttendId:1},{...item,descriptionSnapshot:''},{...item,sourceSnapshot:null}]) assert.equal(validateDraftForIssue(draft,[malformed]).ok,false)
  assert.equal(validateDraftForIssue({...draft,totalAmount:1000},[item,{...item,id:9}]).ok,false)
  assert.equal(validateDraftForIssue({...draft,totalAmount:900},[item,extra,{...extra,id:8}]).ok,false)
  assert.equal(validateDraftForIssue({...draft,totalAmount:700},[item,{...extra,sourceSnapshot:{extraFeeId:4}}]).ok,false)
  const free={...item,unitPrice:0,amount:0}
  assert.equal(validateDraftForIssue({...draft,totalAmount:0},[free]).ok,true)
})
test('digest is stable across JSON key ordering, row order, payment versions, and DATE precision; edits mismatch',()=>{
  const bill={...issued,totalAmount:700}
  bill.issuedSnapshotHash=computeIssuedSnapshotHash(bill,[item,extra])
  assert.equal(inspectIssuedSnapshot({...bill,version:5,issuedAt:new Date('2026-12-01T00:00:01.799Z')},[extra,{...item,sourceSnapshot:Object.fromEntries(Object.entries(item.sourceSnapshot).reverse())}]),'verified')
  assert.equal(inspectIssuedSnapshot({...bill,studentNameSnapshot:'另一位'},[item,extra]),'mismatch')
  assert.equal(inspectIssuedSnapshot(bill,[{...item,descriptionSnapshot:'改名'},extra]),'mismatch')
  assert.equal(inspectIssuedSnapshot(bill,[item]),'mismatch')
  assert.equal(inspectIssuedSnapshot({...bill,issuedSnapshotHash:null},[item]),'legacy_unverified')
})
test('void releases mutable credit pointer without changing the historical digest; issued release fails verification',async()=>{
  const credit={id:8,TuitionBillId:5,kind:'leave_credit',CourseId:3,descriptionSnapshot:'折抵',quantity:1,unitPrice:100,amount:-100,ActiveLeaveAttendId:4,sourceSnapshot:{attendId:4}}
  const bill={...issued,totalAmount:400};bill.issuedSnapshotHash=computeIssuedSnapshotHash(bill,[item,credit])
  const released={...credit,ActiveLeaveAttendId:null}
  assert.equal(inspectIssuedSnapshot({...bill,status:'void'},[item,released]),'verified')
  assert.equal(inspectIssuedSnapshot(bill,[item,released]),'mismatch')
  const tx={};assert.equal(await checkIssuedSnapshot({findAll:async q=>{assert.equal(q.transaction,tx);return [item,credit]}},bill,tx),'verified')
})
function fixture({duplicate=false,auditFailure=false,refund=false,extraOnly=false,dependents=false}={}) {
  const tx={LOCK:{UPDATE:'UPDATE'}}, calls=[], bill={...draft,...(extraOnly?{isExtraSupplement:true,totalAmount:200}:{})}, claims=[], salaryPlans=[]
  const Unique=class extends Error {}, Exhausted=class extends Error {}
  const Op=Object.fromEntries(['in','ne','gte','lt','lte','or'].map(k=>[k,Symbol(k)]))
  bill.update=async(v,o)=>{assert.equal(o.transaction,tx);calls.push('bill');Object.assign(bill,v)}
  const models={
    sequelize:{options:{timezone:'+00:00'},query:async(sql,o)=>{assert.equal(o.transaction,tx);assert.match(sql,/ScheduleWrites/);calls.push('lock');return [[{id:1}]]},transaction:async(o,fn)=>{const before={...bill}, oldClaims=[...claims],oldPlans=[...salaryPlans];try{return await fn(tx)}catch(error){Object.assign(bill,before);for(const key of Object.keys(bill))if(!(key in before))delete bill[key];claims.splice(0,claims.length,...oldClaims);salaryPlans.splice(0,salaryPlans.length,...oldPlans);throw error}}},
    TuitionBill:{findByPk:async()=>bill,findAll:async q=>dependents&&q.limit===1?[{id:99}]:[],findOne:async()=>({id:99})}, Student:{findByPk:async()=>({id:2})}, Attend:{findAll:async()=>[]},
    TuitionBillItem:{findAll:async q=>{assert.equal(q.transaction,tx);return q.attributes.includes('quantity')?(extraOnly?[extra]:[item]):[]}},
    TuitionCourseClaim:{bulkCreate:async(rows,o)=>{assert.equal(o.transaction,tx);calls.push('claims');if(duplicate)throw new Unique();claims.push(...rows)},update:async(v,o)=>{assert.equal(o.transaction,tx);calls.push('release');claims.forEach(row=>Object.assign(row,v))}},
    SalaryTuitionPlan:{bulkCreate:async(rows,o)=>{assert.equal(o.transaction,tx);calls.push('salary-plans');salaryPlans.push(...rows)}},Payment:{findOne:async()=>null},AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);calls.push('audit');if(auditFailure)throw Error('audit failed')}}
  }
  const deps={'./referenceNumberService':{ReferenceNumberExhaustedError:Exhausted,allocateTuitionDocumentNo:async()=>issued.billNo},'./tuitionCourseChargeService':{getIssuedCourseFees:async()=>[],excludeIssuedCourseFees},'./tuitionPaymentAllocationService':{buildPayableItems:items=>items.filter(i=>i.amount>0).map(i=>({itemId:i.id,amount:i.amount}))},'./tuitionPaymentStateService':{},'./tuitionPricingService':{getStudentTuitionPreview:async()=>preview},'./tuitionRefundService':{hasTuitionBillRefund:async()=>refund},'./tuitionReportService':{}}
  const file=require.resolve('../services/tuitionBillService'), load=Module._load; delete require.cache[file]
  Module._load=function(request,parent,...rest){if(parent?.filename===file){if(request==='sequelize')return {Op,Transaction:{ISOLATION_LEVELS:{READ_COMMITTED:'READ COMMITTED'}},UniqueConstraintError:Unique,ValidationError:class extends Error{}};if(request==='../models')return models;if(Object.hasOwn(deps,request))return deps[request]}return load.call(this,request,parent,...rest)}
  let service;try{service=require(file)}finally{Module._load=load;delete require.cache[file]}
  return {bill,claims,salaryPlans,calls,issue:()=>service.issueTuitionBill({billId:5,billVersion:0,actorId:1}),voidBill:()=>service.voidIssuedTuitionBill({billId:5,billVersion:bill.version,actorId:1,reason:'核對作廢'})}
}
test('issue creates unique claims and immutable digest atomically; legal void releases claims but preserves digest',async()=>{
  const f=fixture();assert.equal((await f.issue()).ok,true);assert.deepEqual(f.calls,['lock','claims','bill','salary-plans','audit']);assert.equal(f.claims[0].sourceKey,'session:9');assert.equal(f.salaryPlans[0].plan[0].amount,500);assert.equal(inspectIssuedSnapshot(f.bill,[item]),'verified')
  const digest=f.bill.issuedSnapshotHash;assert.equal((await f.issue()).changed,false);assert.equal((await f.voidBill()).ok,true);assert.ok(f.claims[0].releasedAt);assert.equal(f.bill.issuedSnapshotHash,digest)
})
test('conflicting claim and failed audit roll back the whole issue; refund history blocks void',async()=>{
  const f=fixture({duplicate:true});assert.equal((await f.issue()).code,'ISSUED_COURSE_FEES_REQUIRE_REVIEW');assert.equal(f.bill.status,'draft');assert.deepEqual(f.claims,[])
  const g=fixture({auditFailure:true});await assert.rejects(g.issue(),/audit failed/);assert.equal(g.bill.status,'draft');assert.deepEqual(g.claims,[]);assert.deepEqual(g.salaryPlans,[])
  const h=fixture({refund:true});await h.issue();assert.equal((await h.voidBill()).code,'BILL_HAS_PAYMENT');assert.equal(h.bill.status,'issued');assert.equal(h.claims[0].releasedAt,undefined)
})

test('issued-source read covers all months and refuses altered official snapshot rather than treating it as unbilled',async()=>{
  const bill={...issued,billingMonth:'2026-11'};bill.issuedSnapshotHash=computeIssuedSnapshotHash(bill,[item])
  const tx={},file=require.resolve('../services/tuitionCourseChargeService'),load=Module._load;delete require.cache[file]
  let rows=[item]
  Module._load=function(request,parent,...rest){if(parent?.filename===file){if(request==='sequelize')return {Op:{in:Symbol('in')}};if(request==='../models')return {TuitionBill:{findAll:async q=>{assert.deepEqual(q.where,{StudentId:2,status:'issued'});assert.equal(q.transaction,tx);return [bill]}},TuitionBillItem:{findAll:async q=>{assert.equal(q.transaction,tx);return rows}}}}return load.call(this,request,parent,...rest)}
  let service;try{service=require(file)}finally{Module._load=load;delete require.cache[file]}
  assert.equal((await service.getIssuedCourseFees({studentId:2,billingMonth:'2026-12'},tx))[0].TuitionBill.billingMonth,'2026-11')
  rows=[{...item,amount:1}]
  assert.equal(excludeIssuedCourseFees(preview,await service.getIssuedCourseFees({studentId:2},tx)).code,'ISSUED_COURSE_FEES_REQUIRE_REVIEW')
})

test('extra-only supplement requires genuine extra item, no course or credit; issue never creates course claims',async()=>{
  const b={...draft,isExtraSupplement:true,totalAmount:200}
  assert.equal(validateDraftForIssue(b,[extra]).ok,true)
  assert.equal(validateDraftForIssue({...b,totalAmount:700},[extra,item]).ok,false)
  assert.equal(validateDraftForIssue({...b,SupplementCourseId:3},[extra]).ok,false)
  assert.equal(validateDraftForIssue({...b,totalAmount:0},[]).ok,false)
  const f=fixture({extraOnly:true});assert.equal((await f.issue()).ok,true);assert.deepEqual(f.claims,[]);assert.equal(inspectIssuedSnapshot(f.bill,[extra]),'verified');assert.equal(inspectIssuedSnapshot({...f.bill,isExtraSupplement:false},[extra]),'mismatch')
})
test('main invoice cannot be voided while a supplemental invoice is active',async()=>{
  const f=fixture({dependents:true});assert.equal((await f.issue()).ok,true);assert.equal((await f.voidBill()).code,'BILL_HAS_SUPPLEMENTS');assert.equal(f.bill.status,'issued')
})
