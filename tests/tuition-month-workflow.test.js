const test = require('node:test')
const assert = require('node:assert/strict')
const { buildMonthActions, createMonthlyTuitionReader } = require('../services/tuitionMonthService')
const { COURSE_TYPES } = require('../constants/courseOptions')
const course = (id, sessionId) => ({ course:{id,name:'數學',type:COURSE_TYPES.PER_LESSON},quantity:1,billableCount:1,unitPrice:500,baseAmount:500,
  calendars:[{id:sessionId,enrollmentId:9,startAt:new Date('2026-12-01T08:00Z'),endAt:new Date('2026-12-01T09:00Z'),status:'scheduled'}] })
const preview={ok:true,billingMonth:'2026-12',courses:[course(1,3),course(2,4)],baseSubtotal:1000,reviewItems:[]}
const bill=(status,SupplementCourseId=null)=>({status,SupplementCourseId})
const result=(...rows)=>({ok:true,rows})
const issued={CourseId:1,quantity:1,sourceSnapshot:{billingType:COURSE_TYPES.PER_LESSON,billableCount:1,calendars:[{calendarId:3}]},TuitionBill:{billingMonth:'2026-12'}}
test('month workflow keeps gross and unbilled separate and offers only valid next actions',()=>{
  assert.equal(buildMonthActions(preview,result(),[]).canCreateDraft,true)
  assert.equal(buildMonthActions(preview,result(bill('draft')),[]).canCreateDraft,false)
  const month=buildMonthActions(preview,result(bill('issued')), [issued])
  assert.equal(month.adjusted.baseSubtotal,500);assert.equal(preview.baseSubtotal,1000)
  assert.deepEqual(month.supplement.options.map(x=>x.course.id),[2])
  assert.deepEqual(buildMonthActions(preview,result(bill('issued'),bill('draft',2)),[issued]).supplement.options,[])
  assert.equal(buildMonthActions(preview,result(bill('void')),[]).canCreateDraft,true)
})
test('review issues block draft, global ambiguity blocks all supplements, per-course ambiguity only blocks affected course',()=>{
  for (const reviewItems of [[{code:'UNCONFIRMED',courseId:2}],[{code:'UNCONFIRMED'}]]) {
    const p={...preview,reviewItems}
    assert.equal(buildMonthActions(p,result(),[]).canCreateDraft,false)
    assert.deepEqual(buildMonthActions(p,result(bill('issued')),[issued]).supplement.options,[])
  }
  const p={...preview,reviewItems:[{code:'UNCONFIRMED',courseId:1}]}
  assert.deepEqual(buildMonthActions(p,result(bill('issued')),[issued]).supplement.options.map(x=>x.course.id),[2])
  assert.equal(buildMonthActions(preview,{ok:false},[]).canCreateDraft,false)
})
test('all month reads share exactly one snapshot; no nested transaction or write',async()=>{
  const tx={options:{readOnly:true}}, calls=[]
  const stub=(name,value)=>async(input,transaction)=>{assert.equal(transaction,tx);calls.push(name);return value}
  const read=createMonthlyTuitionReader({readTuitionSnapshot:async fn=>{calls.push('snapshot');return fn(tx)},
    getStudentTuitionPreview:stub('pricing',preview),getStudentTuitionBillsForMonth:stub('bills',result(bill('issued'))),
    getIssuedCourseFees:stub('sources',[issued]),getPreviousMonthLeaveReviews:stub('leave',{rows:[]})})
  const r=await read({studentId:5,billingMonth:'2026-12'})
  assert.equal(r.adjusted.baseSubtotal,500);assert.deepEqual(calls,['snapshot','pricing','bills','sources','leave'])
})

test('extra-only draft has independent slot and requires an issued non-extra invoice',()=>{
  const extraDraft={...bill('draft'),isExtraSupplement:true}; const extraIssued={...bill('issued'),isExtraSupplement:true}
  assert.equal(buildMonthActions(preview,result(),[]).canCreateExtraSupplement,false)
  assert.equal(buildMonthActions(preview,result(extraIssued),[]).canCreateExtraSupplement,false)
  assert.equal(buildMonthActions(preview,result(bill('issued'),extraDraft),[]).canCreateExtraSupplement,false)
  assert.equal(buildMonthActions(preview,result(bill('issued'),extraIssued),[]).canCreateExtraSupplement,true)
})
