const test=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module')
function fixture(){
 const tx={LOCK:{UPDATE:'UPDATE'}}, actor={id:1,name:'主持',isActive:true,isAdmin:false,sessionVersion:4}, users=[actor,{id:2,isActive:true,isAdmin:false,sessionVersion:4},{id:3,isActive:true,isAdmin:true,sessionVersion:4}],members=[],files=[],audits=[],meetings=[]
 const row=(values)=>{const r={...values};r.get=()=>Object.fromEntries(Object.entries(r).filter(([k,v])=>typeof v!=='function'));r.update=async(values,o)=>{assert.equal(o.transaction,tx);Object.assign(r,values);return r};return r}
 const models={sequelize:{query:async(sql,o)=>{assert.match(sql,/ScheduleWrites.*FOR UPDATE/);assert.equal(o.transaction,tx);return [[{id:1}]]},transaction:fn=>fn(tx)},
 User:{findByPk:async id=>users.find(u=>u.id===id),findAll:async q=>users.filter(u=>u.isActive&&q.where.id.includes(u.id))},
 Teacher:{findAll:async q=>q.where.UserId===1?[{id:7}]:q.where.UserId===2?[{id:8}]:[]},
 Meeting:{findByPk:async id=>meetings.find(m=>m.id===id)},
 MeetingParticipant:{findAll:async q=>members.filter(m=>m.MeetingId===q.where.MeetingId),destroy:async q=>{assert.equal(q.transaction,tx);for(let i=members.length-1;i>=0;i--)if(members[i].MeetingId===q.where.MeetingId)members.splice(i,1)},create:async(v,o)=>{assert.equal(o.transaction,tx);members.push(v)}},
 RecordAttachment:{findAll:async q=>files.filter(f=>f.MeetingId===q.where.MeetingId&&!f.retiredAt),update:async(v,o)=>{assert.equal(o.transaction,tx);files.filter(f=>f.MeetingId===o.where.MeetingId&&!f.retiredAt&&(o.where.id===undefined||f.id===o.where.id)).forEach(f=>Object.assign(f,v))},create:async(v,o)=>{assert.equal(o.transaction,tx);files.push({id:files.length+1,...v})}},
 AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);audits.push(v)}}}
 const createSchoolRecord=async(model,values,attachments,transaction)=>{assert.equal(transaction,tx);const m=row({id:meetings.length+1,version:0,deletedAt:null,...values});meetings.push(m);for(const f of attachments)await models.RecordAttachment.create({...f,MeetingId:m.id},{transaction});return m}
 const file=require.resolve('../services/meetingService'),original=Module._load
 Module._load=function(request,parent,...rest){if(parent?.filename===file){if(request==='../models')return models;if(request==='./recordAttachmentService')return{createSchoolRecord};if(request==='./teacherService')return{}}return original.call(this,request,parent,...rest)}
 try{delete require.cache[file];return{service:require(file),actor,users,members,files,audits,meetings}}finally{Module._load=original;delete require.cache[file]}
}
const image={name:'first.png',mime:'image/png',data:Buffer.from('image')}
const input={date:'2026-12-02',subject:'會議',content:'[[圖片1]]',richText:true,attachments:[image],participants:'2'}
test('meeting writes preserve original content and retired attachment IDs; only organizer or admin may edit and only admin may delete',async()=>{
 const f=fixture(),{service,actor,users,files,members,audits}=f
 const created=await service.createMeeting({...input,viewer:actor});assert.equal(created.organizerId,1);assert.equal(created.TeacherId,7);assert.deepEqual(members,[{MeetingId:1,UserId:2}])
 const edit={...input,meetingId:'1',version:'0',replace:true,attachments:[{...image,name:'second.png'}],participants:'3'}
 assert.equal(await service.updateMeeting({...edit,viewer:users[1]}),false)
 assert.equal(await service.deleteMeeting({viewer:actor,meetingId:'1',version:'0'}),false)
 assert.equal(await service.updateMeeting({...edit,viewer:actor,participants:'999'}),false)
 assert.equal(await service.updateMeeting({...edit,viewer:actor,replace:false}),false)
 assert.equal(files.length,1);assert.equal(audits.length,1)
 assert.ok(await service.updateMeeting({...edit,viewer:actor}));assert.equal(files.length,2);assert.ok(files[0].retiredAt);assert.equal(files[1].retiredAt,undefined);assert.deepEqual(members,[{MeetingId:1,UserId:3}]);assert.deepEqual(audits[1].before.attachments,[1]);assert.deepEqual(audits[1].after.attachments,[2]);assert.deepEqual(audits[1].before.participants,[2])
 assert.equal(await service.updateMeeting({...edit,viewer:actor}),false)
 assert.ok(await service.deleteMeeting({viewer:users[2],meetingId:'1',version:'1'}));assert.equal(f.meetings.length,1);assert.ok(created.deletedAt);assert.equal(files.length,2);assert.equal(audits[1].reason,null);assert.equal(audits[2].reason,null)
 assert.equal(await service.updateMeeting({...edit,viewer:users[2],version:'2'}),false)
})
test('admin without Teacher can create meeting, but stale account version and malformed attachment references cannot',async()=>{
 const f=fixture(),admin=f.users[2]
 assert.equal(await f.service.createMeeting({...input,viewer:{...admin,sessionVersion:3}}),false)
 assert.equal(await f.service.createMeeting({...input,viewer:admin,attachments:[]}),false)
 const row=await f.service.createMeeting({...input,viewer:admin});assert.equal(row.organizerId,3);assert.equal(row.TeacherId,null)
})
test('existing inactive participants can remain or be removed, but cannot be newly added',async()=>{
 const {service,actor,users,members}=fixture()
 await service.createMeeting({...input,viewer:actor});users[1].isActive=false
 const edit={...input,viewer:actor,meetingId:'1',version:'0',replace:false,attachments:[],participants:'2'}
 assert.ok(await service.updateMeeting(edit));assert.deepEqual(members,[{MeetingId:1,UserId:2}])
 assert.ok(await service.updateMeeting({...edit,version:'1',participants:''}));assert.deepEqual(members,[])
 assert.equal(await service.updateMeeting({...edit,version:'2',participants:'2'}),false)
})

test('selective removal retains attachment IDs, appends uploads and audits active order',async()=>{
 const {service,actor,files,audits}=fixture()
 const pdf={name:'notes.pdf',mime:'application/pdf',data:Buffer.from('%PDF-')}
 await service.createMeeting({...input,viewer:actor,content:'[[圖片2]]',attachments:[pdf,image]})
 const edit={...input,viewer:actor,meetingId:'1',version:'0',removedAttachmentIds:'1',attachments:[{...image,name:'new.png'}],content:'[[圖片1]] [[圖片2]]'}
 for(const removedAttachmentIds of ['999','1,1','01',['1']])assert.equal(await service.updateMeeting({...edit,removedAttachmentIds}),false)
 assert.equal(await service.updateMeeting({...edit,removedAttachmentIds:'',attachments:[image,image]}),false)
 assert.equal(await service.updateMeeting({...edit,content:'[[圖片3]]'}),false)
 assert.equal(audits.length,1)
 assert.ok(await service.updateMeeting(edit))
 assert.ok(files[0].retiredAt);assert.equal(files[1].retiredAt,undefined);assert.equal(files[2].retiredAt,undefined)
 assert.deepEqual(audits[1].before.attachments,[1,2]);assert.deepEqual(audits[1].after.attachments,[2,3])
 assert.equal(await service.updateMeeting({...edit,version:'1',attachments:[]}),false) // already retired ID
 assert.ok(await service.updateMeeting({...edit,version:'1',removedAttachmentIds:'2,3',attachments:[],content:'無附件'}))
 assert.ok(files.every(f=>f.retiredAt));assert.deepEqual(audits[2].after.attachments,[])
})
