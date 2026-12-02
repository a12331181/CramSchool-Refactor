const test = require('node:test')
const assert = require('node:assert/strict')
const { buildDraftCourseFeeItems, readTuitionBillDiscount, hasMatchingDraftCourseFees } = require('../services/tuitionDraftRules')
const kinds = require('../constants/tuitionBillItemKind')
const { COURSE_TYPES } = require('../constants/courseOptions')
const { DRAFT_NON_BLOCKING_REVIEW_CODES } = require('../constants/tuitionDraftReview')
const calendar = {id:5,enrollmentId:9,sessionGrantId:3,startAt:new Date('2026-12-01T08:00:00Z'),endAt:new Date('2026-12-01T09:00:00Z'),status:'scheduled'}
const entry = {course:{id:1,name:' 數學 ',type:COURSE_TYPES.PER_LESSON},quantity:1,unitPrice:500,baseAmount:500,billableCount:1,calendars:[calendar]}
const preview = (courses=[entry],reviewItems=[]) => ({ok:true,courses,reviewItems})

test('draft course fee snapshot preserves exact enrollment and single-session grant evidence', () => {
  const result=buildDraftCourseFeeItems(preview())
  assert.equal(result.ok,true);assert.equal(result.totalAmount,500)
  const [item]=result.items
  assert.equal(item.descriptionSnapshot,'數學');assert.equal(item.amount,500)
  assert.deepEqual(item.sourceSnapshot.calendars,[{calendarId:5,enrollmentId:9,sessionGrantId:3,startAt:calendar.startAt.toISOString(),endAt:calendar.endAt.toISOString(),status:'scheduled'}])
  assert.equal(hasMatchingDraftCourseFees(result.items,[entry]),true)
  assert.equal(hasMatchingDraftCourseFees(result.items,[{...entry,calendars:[{...calendar,status:'completed'}]}]),true)
  for(const change of [{sessionGrantId:4},{enrollmentId:10},{endAt:new Date('2026-12-01T09:30:00Z')}]) assert.equal(hasMatchingDraftCourseFees(result.items,[{...entry,calendars:[{...calendar,...change}]}]),false)
  assert.equal(hasMatchingDraftCourseFees([item,item],[entry]),false)
})

test('draft rules retain existing free course, blocking review, and amount boundaries', () => {
  assert.equal(buildDraftCourseFeeItems(preview([{...entry,unitPrice:0,baseAmount:0}])).totalAmount,0)
  assert.equal(buildDraftCourseFeeItems(preview([{...entry,baseAmount:499}])).code,'INVALID_AMOUNT')
  assert.equal(buildDraftCourseFeeItems(preview([{...entry,unitPrice:100001,baseAmount:100001}])).code,'INVALID_AMOUNT')
  assert.equal(buildDraftCourseFeeItems(preview([])).code,'NO_COURSES_IN_BILLING_MONTH')
  assert.equal(buildDraftCourseFeeItems(preview([entry],[{code:'ENROLLMENT_UNCONFIRMED',courseId:1}])).code,'DRAFT_REQUIRES_REVIEW')
  const code=[...DRAFT_NON_BLOCKING_REVIEW_CODES][0]
  assert.equal(buildDraftCourseFeeItems(preview([entry],[{code,courseId:1}])).ok,true)
})

test('draft discount recognition rejects duplicate or malformed adjustments without editing data', () => {
  const discount={kind:kinds.DISCOUNT,quantity:1,unitPrice:100,amount:-100,reason:'優惠'}
  assert.deepEqual(readTuitionBillDiscount([]),{ok:true,item:null})
  assert.deepEqual(readTuitionBillDiscount([discount]),{ok:true,item:discount})
  for(const items of [[discount,discount],[{...discount,amount:100}],[{...discount,CourseId:1}],[{...discount,reason:''}]]) assert.equal(readTuitionBillDiscount(items).code,'DISCOUNT_REQUIRES_REVIEW')
})

test('extracted leave service keeps Taipei prior-month boundaries including January rollover', () => {
  const { previousMonthWindow, createTuitionLeaveService } = require('../services/tuitionLeaveService')
  const result = previousMonthWindow('2027-01')
  assert.equal(result.reviewMonth, '2026-12')
  assert.equal(result.from.toISOString(), '2026-11-30T16:00:00.000Z')
  assert.equal(result.until.toISOString(), '2026-12-31T16:00:00.000Z')
  assert.equal(previousMonthWindow('2026-13'), null)
  const service = createTuitionLeaveService({}, {})
  assert.equal(typeof service.recordPreviousMonthLeaveReview, 'function')
  assert.equal(typeof service.addLeaveCreditToDraft, 'function')
})
