const test = require('node:test')
const assert = require('node:assert/strict')
const { readCourseCharge, excludeIssuedCourseFees, buildCourseClaims } = require('../services/tuitionChargeRules')
const { COURSE_TYPES: types } = require('../constants/courseOptions')
const per = types.PER_LESSON, monthly = types.MONTHLY
function issued(ids, month = '2026-12', type = per, course = 3) {
  return { id: 12, CourseId: course, kind: 'course_fee', quantity: type === monthly ? 1 : ids.length,
    sourceSnapshot: { billingType: type, billableCount: ids.length, calendars: ids.map(calendarId => ({calendarId})) }, TuitionBill: { billingMonth: month } }
}
function preview(ids, month = '2026-12', type = per, course = 3, price = 500) {
  const quantity = type === monthly ? 1 : ids.length
  return {ok:true, billingMonth:month, reviewItems:[], courses:[{course:{id:course,type}, calendars:ids.map(id=>({id})),quantity, billableCount:ids.length,unitPrice:price,baseAmount:quantity*price}]}
}
test('same-month supplemental bill includes only uncharged session IDs and recomputes subtotal',()=>{
  const result=excludeIssuedCourseFees(preview([1,2,3]),[issued([1,2])])
  assert.deepEqual(result.courses[0].calendars,[{id:3}]); assert.equal(result.baseSubtotal,500)
  assert.equal(excludeIssuedCourseFees(preview([1]),[issued([1])]).baseSubtotal,null)
})
test('cross-month moved per-lesson, type change, cross-course and ambiguous history block new fees',()=>{
  for(const history of [[issued([1],'2026-11')],[issued([1],'2026-12',monthly)],[issued([1],'2026-12',per,4)],[issued([1]),issued([1])],[issued([1,1])],[{...issued([1]),sourceSnapshot:null}]]) {
    const result=excludeIssuedCourseFees(preview([1,2]),history)
    assert.equal(result.courses.length,0); assert.equal(result.reviewItems[0].code,'ISSUED_COURSE_FEES_REQUIRE_REVIEW')
  }
  assert.equal(excludeIssuedCourseFees(preview([2]),[issued([1],'2026-11')]).courses.length,1)
})
test('monthly claim covers one course and month, not each calendar; next month remains billable',()=>{
  assert.equal(excludeIssuedCourseFees(preview([2],'2026-12',monthly),[issued([1],'2026-12',monthly)]).courses.length,0)
  assert.equal(excludeIssuedCourseFees(preview([2],'2027-01',monthly),[issued([1],'2026-12',monthly)]).courses.length,1)
  assert.deepEqual(readCourseCharge(issued([], '2026-12',monthly),'2026-12').keys,['month:2026-12:3'])
})
test('claims include zero-price sessions and reject duplicate keys or missing sources',()=>{
  const bill={id:8,StudentId:5,billingMonth:'2026-12'}
  const a={...issued([1,2]),amount:0,unitPrice:0}
  assert.deepEqual(buildCourseClaims(bill,[a]).map(x=>x.sourceKey),['session:1','session:2'])
  assert.equal(buildCourseClaims(bill,[a,a]),null)
  assert.equal(buildCourseClaims(bill,[{...a,sourceSnapshot:null}]),null)
  assert.deepEqual(buildCourseClaims(bill,[{...issued([]),amount:0}]),[])
})
