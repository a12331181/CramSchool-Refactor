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
const { evaluateEnrollmentConflicts: inspect } = require('../services/studentEnrollmentConflictRules')
const d = h => new Date(`2026-12-05T${h}:00Z`)
const slot = (id,CourseId,start,end,extra={})=>({id,CourseId,startAt:d(start),endAt:d(end),status:'scheduled',...extra})
const candidate=slot(1,2,'09:00','10:00')
const old={...active,CourseId:3}
const run=(sessions,extras={})=>inspect({courseId:2,now,sessions,periods:[old],...extras})
test('candidate checks current overlapping regular and same-course sessions; adjacent and cancelled are allowed',()=>{
 assert.equal(run([candidate,slot(2,3,'08:30','09:30')]).conflicts.length,1)
 assert.equal(run([candidate,slot(2,2,'09:30','10:30')]).conflicts.length,1)
 assert.equal(run([candidate,slot(2,3,'10:00','11:00')]).conflicts.length,0)
 assert.equal(run([candidate,slot(2,3,'09:30','10:30',{status:'cancelled'})]).conflicts.length,0)
})
test('scheduled standalone and same physical makeup conflicts; no future class is allowed',()=>{
 assert.equal(run([candidate,slot(2,4,'09:30','10:30',{sessionKind:'standalone_makeup'})],{makeupIds:[2]}).conflicts.length,1)
 assert.equal(run([candidate],{makeupIds:[1]}).conflicts.length,1)
 assert.deepEqual(run([]),{review:[],conflicts:[],scheduledCount:0})
})
test('unknown future time requires review while historical date-only is ignored',()=>{
 assert.deepEqual(run([{id:3,CourseId:2,date:'2026-12-06',startAt:null,endAt:null,status:null}]).review,[3])
 assert.deepEqual(run([{id:3,CourseId:2,date:'2026-12-01',startAt:null,endAt:null,status:null}]).review,[])
})
