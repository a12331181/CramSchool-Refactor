const test = require('node:test')
const assert = require('node:assert/strict')
const {createTuitionLeaveService}=require('../services/tuitionLeaveService')
const {COURSE_TYPES}=require('../constants/courseOptions')
const Op=Object.fromEntries(['lt','gte','lte','in'].map(k=>[k,Symbol(k)]))
const startAt=new Date('2026-09-10T08:00Z'), endAt=new Date('2026-09-10T09:00Z')
const calendar={id:9,CourseId:3,startAt,endAt,status:'completed',sessionKind:'regular',Course:{name:'數學'}}
const review={id:1,AttendId:4,attendVersion:0,decision:'approved'}
const attend={id:4,StudentId:2,CalendarId:9,version:0,status:'excused',Calendar:calendar}
const item={id:8,TuitionBillId:6,CourseId:3,quantity:1,unitPrice:800,sourceSnapshot:{billingType:COURSE_TYPES.PER_LESSON,billableCount:1,calendars:[{calendarId:9}]}}
function fixture({used=false,refunded=false,fullyPaid=true,duplicate=false,kind='regular',status='completed'}={}) {
  const tx={}, models={sequelize:{options:{timezone:'+00:00'}},Calendar:{findByPk:async()=>({...calendar,sessionKind:kind,status})},Course:{},
    Attend:{findOne:async()=>attend,findAll:async q=>{assert.equal(q.include[0].where.startAt[Op.lt].toISOString(),'2026-11-30T16:00:00.000Z');return [attend,{...attend,id:5},{...attend,id:7,Calendar:{...calendar,startAt:new Date('2026-11-20T08:00Z')}}]}},
    TuitionLeaveReview:{findOne:async()=>review,findAll:async()=>[review]},MakeupLesson:{findOne:async()=>null,findAll:async()=>[]},
    TuitionBill:{findAll:async q=>{assert.equal(q.where.billingMonth[Op.lt],'2026-12');return [{id:6,status:'issued',billingMonth:'2026-09'}]}},
    TuitionBillItem:{findAll:async q=>q.where.ActiveLeaveAttendId?[]:duplicate?[item,{...item,id:9}]:[item],findOne:async()=>used?{id:12,TuitionBillId:13}:null}}
  const service=createTuitionLeaveService(models,{Op,getTuitionBillPaymentStatus:async()=>({ok:true,isFullyPaid:fullyPaid}),hasTuitionBillRefund:async()=>refunded})
  return {service,tx}
}
test('prior approved credits persist across multiple months; old pending does not block the current month',async()=>{
  const {service,tx}=fixture(); const reviews=await service.getPreviousMonthLeaveReviews({studentId:2,billingMonth:'2026-12'},tx)
  assert.deepEqual(reviews.rows.map(r=>[r.attendId,r.deferred,r.reviewDecision]),[[4,true,'approved'],[7,false,null]])
  const result=await service.findPreviousMonthLeaveBillSource({studentId:2,attendId:4,billingMonth:'2026-12'},tx)
  assert.equal(result.ok,true);assert.equal(result.source.billingMonth,'2026-09');assert.equal(result.source.originalUnitPrice,800)
  const options=await service.getDraftLeaveCreditOptions({id:10,StudentId:2,billingMonth:'2026-12',status:'draft',totalAmount:800},{leaveData:reviews,transaction:tx})
  assert.equal(options.options[0].sourceBillId,6);assert.equal(options.options[0].amount,800)
})
test('deferred credits preserve eligibility, no reuse, refund, partial payment or ambiguous source',async()=>{
  for(const [options,code] of [[{used:true},'LEAVE_CREDIT_ALREADY_IN_USE'],[{refunded:true},'SOURCE_BILL_HAS_REFUND'],[{fullyPaid:false},'SOURCE_BILL_NOT_FULLY_PAID'],[{duplicate:true},'SOURCE_ITEM_AMBIGUOUS'],[{kind:'standalone_makeup'},'LEAVE_UNAVAILABLE'],[{status:'scheduled'},'LEAVE_UNAVAILABLE']]){
    const {service,tx}=fixture(options);const result=await service.getDraftLeaveCreditOptions({id:10,StudentId:2,billingMonth:'2026-12',status:'draft',totalAmount:800},{leaveData:{rows:[{attendId:4,reviewDecision:'approved'}]},transaction:tx})
    assert.equal(result.blocked[0].code,code);assert.equal(result.options.length,0)
  }
})
