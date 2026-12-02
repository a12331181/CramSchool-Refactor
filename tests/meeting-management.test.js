const test = require('node:test')
const assert = require('node:assert/strict')
const { canEditMeeting } = require('../policies/recordAccess')
const { participantIds, validMeeting, validReferences } = require('../services/meetingRules')
const { allowsMultipart } = require('../utils/requestSecurity')
test('meeting organiser and administrator edit, participants cannot edit, deleted meetings deny all',()=>{
  const meeting={organizerId:1,TeacherId:5}
  const viewer={id:1,isActive:true}
  assert.equal(canEditMeeting(viewer,meeting,5),true)
  assert.equal(canEditMeeting({...viewer,id:2},meeting,5),false)
  assert.equal(canEditMeeting({...viewer,id:2,isAdmin:true},meeting,null),true)
  assert.equal(canEditMeeting({...viewer,isAdmin:true},{...meeting,deletedAt:new Date()},5),false)
  assert.equal(canEditMeeting({...viewer,id:2},{...meeting,organizerId:null},5),true)
  assert.equal(canEditMeeting({...viewer,id:2},{...meeting,organizerId:null},null),false)
})
test('participants must have distinct canonical IDs and image markers retain exact attachment positions',()=>{
  assert.deepEqual(participantIds('3, 1'),[1,3]);assert.deepEqual(participantIds(''),[])
  for(const value of ['01','2,2','1,,2','2147483648',[]])assert.equal(participantIds(value),null)
  assert.equal(validMeeting({date:'2026-12-02',subject:'會議',content:'內容'}),true)
  assert.equal(validMeeting({date:'2026-02-30',subject:'會議',content:'內容'}),false)
  assert.equal(validReferences('[[圖片2]]',true,[{mime:'application/pdf'},{mime:'image/png'}]),true)
  assert.equal(validReferences('[[圖片2]]',true,[{mime:'image/png'}]),false)
  assert.equal(validReferences('[[圖片1]]',true,[{mime:'application/pdf'}]),false)
  assert.equal(allowsMultipart('POST','/cramschool/meetings/12/edit'),true)
})
test('meeting reader query includes membership, organiser and only uniquely linked legacy author',async()=>{
  const { meetingWhere }=require('../policies/recordAccess')
  const Op={and:Symbol(),or:Symbol(),in:Symbol()}
  const models={Sequelize:{Op},Teacher:{findAll:async()=>[{id:3}]},MeetingParticipant:{findAll:async q=>{assert.equal(q.where.UserId,5);return [{MeetingId:9}]}}}
  const where=await meetingWhere(models,{id:5,isActive:true},{id:9})
  assert.equal(where.deletedAt,null);assert.equal(where.id,9)
  assert.deepEqual(where[Op.and][0][Op.or],[{organizerId:5},{id:{[Op.in]:[9]}},{organizerId:null,TeacherId:3}])
  assert.equal(await meetingWhere(models,{id:5,isActive:false}),null)
  assert.deepEqual(await meetingWhere(models,{id:5,isActive:true,isAdmin:true}),{deletedAt:null})
})
