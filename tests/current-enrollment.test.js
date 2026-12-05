const test = require('node:test')
const assert = require('node:assert/strict')
const { currentMembership, currentMemberships } = require('../services/currentEnrollmentRules')
const now = new Date('2026-12-05T08:00:00Z')
const active = {id:1,StudentId:1,CourseId:2,startsOn:'2026-12-05',startsAt:new Date('2026-12-05T07:00:00Z'),endsOn:null,endsAt:null,status:'active'}
test('current membership uses precise time and excludes closed or malformed active intervals',()=>{
 assert.equal(currentMembership([active],now).state,'active')
 assert.equal(currentMembership([{...active,startsAt:new Date('2026-12-05T09:00:00Z')}],now).state,'review')
 assert.equal(currentMembership([{...active,endsOn:'2026-12-06'}],now).state,'review')
 assert.equal(currentMembership([{...active,startsOn:null}],now).state,'review')
 assert.equal(currentMembership([active,{...active,id:2}],now).state,'review')
})
test('ended history remains independent; overlap is not a current membership',()=>{
 const ended={...active,id:2,startsOn:'2026-12-01',startsAt:null,endsOn:'2026-12-05',endsAt:new Date('2026-12-05T07:00:00Z'),status:'ended'}
 assert.equal(currentMembership([ended],now).state,'none')
 assert.deepEqual(currentMemberships([ended,active],now),[active])
 assert.equal(currentMembership([active,{...ended,endsAt:new Date('2026-12-05T09:00:00Z')}],now).state,'review')
})
