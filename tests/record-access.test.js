const test = require('node:test')
const assert = require('node:assert/strict')
const { recordWhere, meetingWhere, createRecordAccess } = require('../policies/recordAccess')
const { uniqueEndedSession, diaryDateRange } = require('../utils/legacyDiaryEligibility')
const Sequelize = { Op: { and: Symbol('and'), or: Symbol('or'), in: Symbol('in') } }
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
  assert.deepEqual(g.calls[1][1].where, { id: 1, CourseId: 4, TeacherId: 7, deletedAt:null })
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
test('meeting and diary services apply author filter to list, count, homepage and detail queries', async () => {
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
