const test = require('node:test')
const assert = require('node:assert/strict')
const { recordWhere, meetingWhere, createRecordAccess } = require('../policies/recordAccess')
const { uniqueEndedSession, diaryDateRange } = require('../utils/legacyDiaryEligibility')
const Sequelize = { Op: { and: Symbol('and'), or: Symbol('or'), in: Symbol('in'), ne: Symbol('ne') } }
const teacher = { id: 10, isActive: true, isAdmin: false }
const admin = { id: 20, isActive: true, isAdmin: true }
function fixture({ teacherRows = [{ id: 7 }], parent = true } = {}) {
  const calls = []
  const access = createRecordAccess({
    Sequelize, MeetingParticipant: { async findAll(q) { calls.push(['members',q]); return [] } },
    Teacher: { async findAll(q) { calls.push(['teacher', q]); return teacherRows } },
    Meeting: { async findOne(q) { calls.push(['meeting', q]); return parent && (q.where[Sequelize.Op.and]?.[0][Sequelize.Op.or].some(x=>x.TeacherId===7) || !q.where[Sequelize.Op.and]) ? { id: q.where.id } : null } },
    Diary: { async findOne(q) { calls.push(['diary', q]); return parent && q.where.CourseId === 3 ? { id: q.where.id } : null } },
    RecordAttachment: { unscoped() { calls.push(['blob-query']); return { async findOne(q) { calls.push(['blob-read', q]); return { name: 'demo.png', mime: 'image/png', data: Buffer.from('a') } } } } }
  })
  return { access, calls }
}
test('legacy record scope limits authors before filtering and never overrides identity', async () => {
  const f = fixture()
  const scope = await f.access.getRecordScope(teacher)
  assert.deepEqual(recordWhere(scope, { id: 3, TeacherId: 999 }), { id: 3, TeacherId: 7 })
  assert.deepEqual(f.calls[0][1].where, { UserId: 10 })
  assert.equal(f.calls[0][1].limit, 2)
  assert.deepEqual(recordWhere(await f.access.getRecordScope(admin), { id: 3 }), { id: 3 })
  assert.equal(recordWhere({ admin: false }, {}), null)
})
test('disabled, missing and ambiguous authors cannot read or access BLOB', async () => {
  for (const [viewer, teacherRows] of [[{ ...admin, isActive: false }, [{ id: 7 }]], [teacher, []], [teacher, [{ id: 7 }, { id: 8 }]]]) {
    const f = fixture({ teacherRows })
    assert.equal(await f.access.getAuthorizedRecordFile({ meetingId: '1', fileId: '2' }, viewer), null)
    assert.ok(!f.calls.some(c => c[0] === 'blob-query'))
  }
})
test('unauthorized meeting parent or mismatched diary course never reads attachment data', async () => {
  const f = fixture({ parent: false })
  assert.equal(await f.access.getAuthorizedRecordFile({ meetingId: '1', fileId: '2' }, teacher), null)
  assert.equal(f.calls[2][1].where.deletedAt, null); assert.equal(f.calls[2][1].where[Sequelize.Op.and][0][Sequelize.Op.or].at(-1).TeacherId,7)
  assert.ok(!f.calls.some(c => c[0] === 'blob-query'))
  const g = fixture()
  assert.equal(await g.access.getAuthorizedRecordFile({ diaryId: '1', courseId: '4', fileId: '2' }, teacher), null)
  assert.deepEqual(g.calls[1][1].where, { id: 1, CourseId: 4, TeacherId: 7, deletedAt:null, CalendarId:{[Sequelize.Op.ne]:null} })
  assert.ok(!g.calls.some(c => c[0] === 'blob-query'))
})
test('valid attachments require exact mutually exclusive parent ID and scoped author', async () => {
  const f = fixture()
  assert.ok(await f.access.getAuthorizedRecordFile({ diaryId: '1', courseId: '3', fileId: '2' }, teacher))
  assert.deepEqual(f.calls.map(c => c[0]), ['teacher', 'diary', 'blob-query', 'blob-read'])
  assert.deepEqual(f.calls[3][1].where, { id: 2, DiaryId: 1, MeetingId: null, retiredAt: null })
  const g = fixture()
  assert.ok(await g.access.getAuthorizedRecordFile({ meetingId: '4', fileId: '5' }, admin))
  assert.deepEqual(g.calls[0][1].where, { id: 4, deletedAt: null })
  assert.deepEqual(g.calls[2][1].where, { id: 5, DiaryId: null, MeetingId: 4, retiredAt: null })
})
test('malformed IDs and simultaneous parent types are rejected before DB access', async () => {
  const f = fixture()
  for (const ids of [{ meetingId: '1', diaryId: '2', fileId: '3' }, { diaryId: '2', fileId: '3' }, { meetingId: '01', fileId: '3' }, { meetingId: '1', fileId: '2147483648' }, { meetingId: '1', courseId: '2', fileId: '3' }]) {
    assert.equal(await f.access.getAuthorizedRecordFile(ids, teacher), null)
  }
  assert.deepEqual(f.calls, [])
})
test('legacy diary creation accepts only one ended formal session on the Taipei date', () => {
  const date = '2026-11-26'
  const startAt = new Date('2026-11-25T16:30:00Z'), endAt = new Date('2026-11-25T17:30:00Z')
  const row = { id: 1, startAt, endAt, status: 'scheduled' }
  const now = new Date('2026-11-25T17:30:00Z')
  assert.deepEqual(uniqueEndedSession([row], date, now), row)
  assert.equal(uniqueEndedSession([row, { ...row, id: 2 }], date, now), null)
  assert.equal(uniqueEndedSession([{ ...row, status: 'cancelled' }], date, now), null)
  assert.equal(uniqueEndedSession([{ ...row, endAt: new Date(now.getTime() + 1) }], date, now), null)
  assert.equal(uniqueEndedSession([row], '2026-11-25', now), null)
  assert.equal(uniqueEndedSession([{ ...row, startAt: null }], date, now), null)
  assert.equal(diaryDateRange('2026-02-29'), null)
  assert.equal(diaryDateRange(date).start.toISOString(), '2026-11-25T16:00:00.000Z')
})

// 對實際 Service 的查詢參數做測試；此處替換 ORM 依賴，不連線真實 MySQL。
function loadService(relative, stubs) {
  const Module = require('node:module')
  const filename = require.resolve(relative)
  const original = Module._load
  try {
    delete require.cache[filename]
    Module._load = function(request, parent, ...rest) {
      if (parent?.filename === filename && Object.hasOwn(stubs, request)) return stubs[request]
      return original.call(this, request, parent, ...rest)
    }
    return require(filename)
  } finally {
    Module._load = original
    delete require.cache[filename]
  }
}
test('meeting and diary services apply author filter to homepage and detail queries', async () => {
  const calls = []
  const table = type => ({
    async findAll(q) { calls.push([type, 'list', q]); return [] },
    async findAndCountAll(q) { calls.push([type, 'count', q]); return { rows: [], count: 0 } },
    async findOne(q) { calls.push([type, 'detail', q]); return null }
  })
  const models = { Sequelize, MeetingParticipant: { async findAll(){return []} }, Meeting: table('meeting'), Diary: table('diary'), Course: {}, Calendar: {}, Teacher: { async findAll() { return [{ id: 7 }] } } }
  const policy = createRecordAccess(models)
  const stubs = { '../models': models, '../policies/recordAccess': { recordWhere, meetingWhere, getRecordScope: policy.getRecordScope }, './recordAttachmentService': {}, './teacherService': { getTeacherAccountInclude: () => ({}) }, sequelize: { Op: {} } }
  const meetings = loadService('../services/meetingService', stubs)
  const diaries = loadService('../services/diaryService', stubs)
  await meetings.getRecentMeetings(5, teacher); await meetings.getMeetingsPage({ offset: 20, limit: 10, viewer: teacher }); await meetings.getMeetingDetails('1', teacher)
  await diaries.getRecentDiaries(4, teacher); await diaries.getDiaryDetails({ courseId: '3', diaryId: '1', viewer: teacher })
  assert.equal(calls.length, 5)
  for (const [kind, , q] of calls) { if(kind==='meeting') {assert.equal(q.where.deletedAt,null);assert.equal(q.where[Sequelize.Op.and][0][Sequelize.Op.or].at(-1).TeacherId,7)} else assert.equal(q.where.TeacherId,7) }
  assert.equal(calls[1][2].offset, 20)
  assert.equal(calls[4][2].where.id,1); assert.equal(calls[4][2].where.CourseId,3); assert.equal(calls[4][2].where.TeacherId,7); assert.equal(calls[4][2].where.deletedAt,null); assert.ok(Object.hasOwn(calls[4][2].where,'CalendarId'))
  assert.equal(calls[3][2].include[0].where, undefined) // 關課歷史不被 active-only 內連接隱藏。
  await meetings.getMeetingsPage({ offset: 0, limit: 10, viewer: admin })
  assert.deepEqual(calls.at(-1)[2].where, {deletedAt:null})
  const before = calls.length
  await meetings.getRecentMeetings(5, { ...teacher, isActive: false })
  await diaries.getDiaryCourseDirectory({ offset: 0, limit: 10, viewer: { ...teacher, isActive: false } })
  assert.equal(calls.length, before)
})
test('session diary creation uses exact ended session, rejects duplicates, admin and ambiguous legacy evidence', async () => {
  let saved=0, duplicate=false, legacy=false, ended=true, standalone=false, wrongTeacher=false
  const tx={LOCK:{UPDATE:'update'}},current={...teacher,sessionVersion:2}
  const models={Teacher:{findAll:async()=>[{id:7}]}, User:{findByPk:async(id,o)=>{assert.equal(o.transaction,tx);return current}},Course:{findOne:async()=>({id:3,isActive:true})},
    Calendar:{findOne:async(q)=>{assert.equal(q.where.CourseId,3);return ended?{id:q.where.id,CourseId:3,TeacherId:wrongTeacher?8:7,status:'completed',startAt:new Date('2024-11-26T02:00:00Z'),endAt:new Date('2024-11-26T03:00:00Z'),sessionKind:standalone?'standalone_makeup':'regular'}:null}},
    Diary:{findOne:async q=>q.where.CalendarId==null?legacy?{id:4}:null:duplicate?{id:4}:null},RecordAttachment:{findAll:async()=>[]},AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);assert.equal(v.after.CalendarId,2)}},
    sequelize:{query:async(sql,o)=>{assert.match(sql,/ScheduleWrites.*FOR UPDATE/);assert.equal(o.transaction,tx);return [[{id:1}]]},transaction:fn=>fn(tx)}}
  const policy=createRecordAccess(models)
  const service=loadService('../services/diaryService',{'../models':models,'../policies/recordAccess':{recordWhere,getRecordScope:policy.getRecordScope},'./teacherService':{},sequelize:{Op:{}},'./recordAttachmentService':{createSchoolRecord:async(model,values,files,t)=>{assert.equal(t,tx);assert.equal(values.CalendarId,2);assert.equal(values.TeacherId,7);saved++;return {id:3,get:()=>values}}}})
  const input={courseId:'3',calendarId:'2',subject:'test',content:'test',viewer:current}
  assert.equal(await service.createDiary({...input,viewer:admin}),false)
  ended=false;assert.equal(await service.createDiary(input),false)
  ended=true;duplicate=true;assert.equal(await service.createDiary(input),false)
  duplicate=false;legacy=true;assert.equal(await service.createDiary(input),false)
  legacy=false;wrongTeacher=true;assert.equal(await service.createDiary(input),false)
  wrongTeacher=false;assert.equal((await service.createDiary(input)).id,3);assert.equal(saved,1)
  standalone=true;assert.equal((await service.createDiary(input)).id,3);assert.equal(saved,2)
})

test('diary directory scopes courses before pagination and counts only visible formal records',async()=>{
 const Op=Object.fromEntries(['and','or','in','ne','lte','lt','gt'].map(k=>[k,Symbol(k)]))
 const scope={admin:false,teacherId:7},calls=[]
 const models={sequelize:{fn:(...a)=>a,col:x=>x,where:(...a)=>a},
  Diary:{findAll:async q=>{calls.push(['diary',q]);return q.attributes.length===1?[{CourseId:3},{CourseId:null}]:[{CourseId:3,diaryCount:'2'}]}},
  Calendar:{findAll:async q=>{calls.push(['calendar',q]);return[{CourseId:4}]}},
  Course:{findAndCountAll:async q=>{calls.push(['course',q]);return{count:25,rows:[{id:3,Teacher:{name:'王老師',UserId:10,User:{userNo:'T0000000001'}}},{id:4,Teacher:{name:'王老師',UserId:11,User:{userNo:'T0000000002'}}}]}}},Teacher:{}}
 const service=loadService('../services/diaryService',{'../models':models,'../policies/recordAccess':{recordWhere,getRecordScope:async v=>v.isActive?scope:null},'./recordAttachmentService':{},'./teacherService':{getTeacherAccountInclude:()=>({})},sequelize:{Op}})
 assert.deepEqual(await service.getDiaryCourseDirectory({offset:12,limit:12,viewer:{isActive:false}}),{rows:[],count:0});assert.equal(calls.length,0)
 const result=await service.getDiaryCourseDirectory({offset:12,limit:12,viewer:teacher,q:'王',status:'active'})
 const query=calls.find(c=>c[0]==='course')[1];assert.equal(query.offset,12);assert.equal(query.limit,12);assert.deepEqual(query.order,[['id','ASC']]);assert.equal(query.where.isActive,true)
 assert.deepEqual(query.where[Op.and][0][Op.or],[{TeacherId:7},{id:{[Op.in]:[3]}},{isActive:true,id:{[Op.in]:[4]}}]);assert.equal(query.where[Op.and][1][Op.or].length,4)
 const countQuery=calls.at(-1)[1];assert.equal(countQuery.where.TeacherId,7);assert.deepEqual(countQuery.where.CalendarId,{[Op.ne]:null});assert.deepEqual(countQuery.where.CourseId,{[Op.in]:[3,4]});assert.equal(result.count,25);assert.deepEqual(result.rows.map(r=>r.diaryCount),[2,0]);assert.notEqual(result.rows[0].teacherLabel,result.rows[1].teacherLabel)
})

test('directory controller computes actual continuous row numbers from query offset, not IDs',async()=>{
 let args;const controller=loadService('../controllers/diaryController',{'../services/diaryService':{getDiaryCourseDirectory:async q=>{args=q;return {count:25,rows:[{id:900},{id:1200}]}}},'../services/recordAttachmentService':{}})
 const req={query:{page:'2',q:'王',status:'closed'},user:teacher};let output
 const res={locals:{},render:(view,data)=>{output={view,data}},redirect:()=>assert.fail('unexpected redirect')}
 await controller.getDiaryListPage(req,res);assert.equal(args.offset,12);assert.equal(args.limit,12);assert.equal(args.status,'closed');assert.deepEqual(output.data.courses.map(r=>r.rowNumber),[13,14]);assert.equal(output.data.totalCount,25);assert.equal(output.data.firstRow,13);assert.equal(output.data.lastRow,14);assert.match(output.data.nextUrl,/page=3/);assert.match(output.data.nextUrl,/status=closed/)
})

test('diary selective attachment update and reasonless delete preserve original attachment audit and enforce version and teacher',async()=>{
 const tx={LOCK:{UPDATE:'UPDATE'}},viewer={id:10,isActive:true,isAdmin:false,sessionVersion:2}, files=[{id:1,name:'notes.pdf',mime:'application/pdf'},{id:2,name:'image.png',mime:'image/png'}],audits=[]
 const diary={id:8,version:0,CourseId:3,TeacherId:7,CalendarId:4,subject:'舊',content:'[[圖片2]]',richText:true,deletedAt:null}
 diary.get=()=>Object.fromEntries(Object.entries(diary).filter(([,v])=>typeof v!=='function'))
 diary.update=async(v,o)=>{assert.equal(o.transaction,tx);Object.assign(diary,v)}
 const session={id:4,CourseId:3,TeacherId:7,status:'completed',startAt:new Date('2026-01-01T01:00Z'),endAt:new Date('2026-01-01T02:00Z')}
 const course={id:3,isActive:true}; const models={sequelize:{transaction:fn=>fn(tx),query:async()=>[[{id:1}]]},User:{findByPk:async()=>viewer},Course:{findOne:async()=>course},Calendar:{findOne:async()=>session},Diary:{findByPk:async()=>diary},RecordAttachment:{findAll:async()=>files.filter(f=>!f.retiredAt),update:async(v,o)=>{assert.equal(o.transaction,tx);assert.equal(o.where.DiaryId,8);assert.equal(o.where.MeetingId,null);files.filter(f=>o.where.id.includes(f.id)).forEach(f=>Object.assign(f,v))},create:async(v,o)=>{assert.equal(o.transaction,tx);files.push({id:files.length+1,...v})}},AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);audits.push(v)}}}
 const service=loadService('../services/diaryService',{'../models':models,'../policies/recordAccess':{recordWhere,getRecordScope:async v=>v.isAdmin?{admin:true}:{admin:false,teacherId:v.id===10?7:9}},'./recordAttachmentService':{},'./teacherService':{},sequelize:{Op:{}}})
 const edit={viewer,courseId:'3',diaryId:'8',version:'0',subject:'新',content:'[[圖片1]] [[圖片2]]',richText:true,removedAttachmentIds:'1',attachments:[{name:'new.png',mime:'image/png'}]}
 for(const removedAttachmentIds of ['999','1,1',['1']])assert.equal(await service.updateDiary({...edit,removedAttachmentIds}),false)
 assert.equal(await service.updateDiary({...edit,content:'[[圖片3]]'}),false)
 assert.equal(await service.updateDiary({...edit,viewer:{...viewer,isAdmin:true}}),false)
 assert.equal(audits.length,0)
 assert.ok(await service.updateDiary(edit));assert.ok(files[0].retiredAt);assert.equal(files[1].retiredAt,undefined);assert.deepEqual(audits[0].before.attachments,[1,2]);assert.deepEqual(audits[0].after.attachments,[2,3]);assert.equal(audits[0].after.attachmentNames[1].name,'new.png');assert.equal(audits[0].reason,null)
 assert.equal(await service.updateDiary(edit),false)
 course.isActive=false;assert.equal(await service.deleteDiary({...edit,version:'1'}),false);course.isActive=true
 assert.ok(await service.deleteDiary({...edit,version:'1'}));assert.ok(diary.deletedAt);assert.equal(audits[1].reason,null);assert.equal(files.length,3)
})

test('course diary list exposes write actions only for the actual ended session teacher and not for admin or closed courses',async()=>{
 const Op=Object.fromEntries(['and','or','in','ne','lte','lt','gt'].map(k=>[k,Symbol(k)]))
 const course={id:3,name:'班級',TeacherId:7,isActive:true},session={id:4,CourseId:3,TeacherId:7,status:'completed',startAt:new Date('2026-01-01T01:00Z'),endAt:new Date('2026-01-01T02:00Z')},diary={id:8,CalendarId:4,CourseId:3,TeacherId:7,version:0,date:'2026-01-01',Teacher:{name:'王老師',UserId:10,User:{userNo:'T0000000001'}}}
 let query,readScope={admin:false,teacherId:7}
 const models={Course:{findByPk:async()=>course},Calendar:{findOne:async()=>session,findAll:async()=>[session]},Diary:{findAndCountAll:async q=>{query=q;return{rows:[diary],count:1}},findAll:async()=>[diary]},sequelize:{where:(...a)=>a,col:x=>x},Teacher:{}}
 const service=loadService('../services/diaryService',{'../models':models,'../policies/recordAccess':{recordWhere,getRecordScope:async()=>readScope},'./recordAttachmentService':{},'./teacherService':{getTeacherAccountInclude:()=>({})},sequelize:{Op}})
 const args={courseId:3,offset:0,limit:10,viewer:teacher}
 let result=await service.getCourseDiariesPage(args);assert.equal(query.where.TeacherId,7);assert.deepEqual(query.where.CalendarId,{[Op.ne]:null});assert.equal(result.canCreate,false);assert.equal(result.diaries.rows[0].canEdit,true);assert.equal(result.diaries.rows[0].canViewHistory,false);assert.match(result.diaries.rows[0].teacherLabel,/T0000000001/)
 course.isActive=false;result=await service.getCourseDiariesPage(args);assert.equal(result.diaries.rows[0].canEdit,false)
 course.isActive=true;readScope={admin:true};result=await service.getCourseDiariesPage({...args,viewer:admin});assert.equal(result.diaries.rows[0].canViewHistory,true);assert.equal(result.diaries.rows[0].canEdit,false);assert.equal(result.canCreate,false)
})

test('course list diary actions share the directory access rules, not calendar access', async()=>{
 const Op=Object.fromEntries(['and','or','in','ne','lte','lt','gt'].map(k=>[k,Symbol(k)]))
 const scope={admin:false,teacherId:7,ownedCourseIds:[1],substituteCourseIds:[4],pairs:[]}
 // 1 原任、2 本人正式歷史、3 已結束代課、4 未來代課、5 已取消代課、6 他人班級、7 僅舊日誌
 const courses=Array.from({length:7},(_,i)=>({id:i+1,TeacherId:i===0?7:8,isActive:true}))
 const own=[{CourseId:2}], ended=[{CourseId:3}]
 const models={sequelize:{where:(...a)=>a,col:x=>x,fn:(...a)=>a},Teacher:{},
  Diary:{findAll:async q=>{assert.equal(q.where.TeacherId,7);assert.equal(q.where.deletedAt,null);assert.deepEqual(q.where.CalendarId,{[Op.ne]:null});return own}},
  Calendar:{findAll:async q=>{if(q.where.endAt[Op.lte]){assert.deepEqual(q.where.status[Op.in],['scheduled','completed']);assert.ok(q.where[Op.and]);return ended}return [3,4,5].map(CourseId=>({CourseId}))}},
  Course:{findAndCountAll:async q=>{const visible=courses.filter(c=>c.isActive&&(!q.where.id||q.where.id[Op.in].includes(c.id)));return {rows:visible.slice(q.offset,q.offset+q.limit),count:visible.length}},findAll:async q=>{
    const criteria=q.where[Op.or];return courses.filter(c=>(!q.where.id||q.where.id[Op.in].includes(c.id))&&criteria.some(rule=>Object.entries(rule).every(([k,v])=>typeof v==='object'?v[Op.in].includes(c[k]):c[k]===v)))
  }}}
 const stubs={'../models':models,sequelize:{Op},'../policies/recordAccess':{recordWhere,getRecordScope:async()=>scope},'./teacherService':{getTeacherAccountInclude:()=>({})},'./recordAttachmentService':{}}
 const diaryService=loadService('../services/diaryService',stubs)
 const service=loadService('../services/courseService',{...stubs,'./diaryService':diaryService,'./referenceNumberService':{}})
 const Module=require('node:module'), original=Module._load
 let result
 try {
  Module._load=function(request,parent,...rest){if(request==='./diaryService'&&parent?.filename===require.resolve('../services/courseService'))return diaryService;return original.call(this,request,parent,...rest)}
  result=await service.getCourseDirectoryPage({limit:12,offset:0,scope})
  const page=await service.getCourseDirectoryPage({limit:2,offset:4,scope});assert.deepEqual(page.courses.map(c=>c.id),[5]);assert.equal(page.count,5)
  assert.deepEqual(await service.getCourseDirectoryPage({limit:12,offset:0,scope:{admin:false,teacherId:null,ownedCourseIds:[],substituteCourseIds:[]}}),{courses:[],count:0})
 } finally {Module._load=original}
 assert.deepEqual(result.courses.map(c=>c.id),[1,2,3,4,5]);assert.equal(result.count,5)
 assert.deepEqual(result.courses.filter(c=>c.canViewDiaries).map(c=>c.id),[1,2,3])
 assert.equal(result.courses.find(c=>c.id===4).canViewCalendar,true)
 assert.equal(result.courses.find(c=>c.id===5).canViewCalendar,true)
 assert.deepEqual([...await diaryService.getReadableDiaryCourseIds({admin:false,teacherId:null},[1,2])],[])
 assert.deepEqual([...await diaryService.getReadableDiaryCourseIds(scope,[])],[])
})

test('diary list accepts an authorized empty class and still rejects unrelated or future-only substitute classes', async()=>{
 const Op=Object.fromEntries(['and','or','in','ne','lte','lt','gt'].map(k=>[k,Symbol(k)]))
 let course={id:3,TeacherId:7,isActive:true}, ended=false, count=0, scope={admin:false,teacherId:7}
 const models={sequelize:{where:(...a)=>a,col:x=>x},Teacher:{},Course:{findByPk:async()=>course},
 Calendar:{findOne:async q=>{assert.equal(q.where.TeacherId,7);assert.ok(q.where.endAt[Op.lte]);return ended?{id:5}:null},findAll:async()=>[]},
 Diary:{findAndCountAll:async()=>({rows:[],count}),findAll:async()=>[]}}
 const service=loadService('../services/diaryService',{'../models':models,sequelize:{Op},'../policies/recordAccess':{recordWhere,getRecordScope:async()=>scope},'./teacherService':{getTeacherAccountInclude:()=>({})},'./recordAttachmentService':{}})
 const args={courseId:3,offset:0,limit:12,viewer:teacher}
 assert.equal((await service.getCourseDiariesPage(args)).diaries.count,0)
 course.TeacherId=8;assert.equal(await service.getCourseDiariesPage(args),null)
 ended=true;assert.ok(await service.getCourseDiariesPage(args))
 course.isActive=false;assert.equal(await service.getCourseDiariesPage(args),null)
 count=1;assert.ok(await service.getCourseDiariesPage(args))
 count=0;scope={admin:true};assert.ok(await service.getCourseDiariesPage(args))
 course=null;assert.equal(await service.getCourseDiariesPage(args),null)
})
