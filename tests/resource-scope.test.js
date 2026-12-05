const test = require('node:test')
const assert = require('node:assert/strict')
const { createResourceScope, eligiblePairs, studentIds, canReadStudent, canReadCourseRoster, studentCourseIds } = require('../policies/resourceScope')
const now = new Date('2026-11-26T09:00:00Z')
const viewer = { id: 5, isActive: true, isAdmin: false }
const Op = { ne: Symbol('ne'), gt: Symbol('gt'), lte: Symbol('lte') }
const enroll = (CourseId, StudentId, more = {}) => ({ CourseId, StudentId, startsOn: '2026-11-01', endsOn: null, status: 'active', ...more })
function fixture({ standalone=false, teachers = [{ id: 7 }], sessions = [
  { id: 11, CourseId: 2, TeacherId: 7, status: 'scheduled', startAt: new Date('2026-11-26T10:00:00Z'), endAt: new Date('2026-11-26T11:00:00Z') },
  { id: 12, CourseId: 3, TeacherId: 7, status: 'scheduled', startAt: new Date('2026-11-26T07:00:00Z'), endAt: new Date(now.getTime()-30*60000) }
] } = {}) {
  if(standalone)sessions[0].sessionKind='standalone_makeup'
  const calls = []
  const rows = [enroll(1, 21), enroll(1, 22, { startsOn: '2026-11-27' }), enroll(1, 23, { startsOn: null }),
    enroll(1, 24, { endsOn: '2026-11-26', status: 'ended' }), enroll(2, 31), enroll(2, 32), enroll(3, 41), enroll(4, 51)]
  const get = createResourceScope({ Op, SessionEnrollmentGrant:{findAll:async()=>[]},
    Teacher: { async findAll(q) { calls.push('teacher'); assert.equal(q.where.UserId, viewer.id); assert.equal(q.limit, 2); return teachers } },
    Course: { async findAll(q) { assert.equal(q.where.TeacherId, 7); return [{ id: 1, isActive: true }, { id: 4, isActive: false }] } },
    Calendar: { async findAll(q) { assert.equal(q.where.TeacherId, 7); assert.equal(q.where.status, 'scheduled'); assert.equal(q.where.endAt[Op.gt].getTime(), now.getTime()-30*60000); assert.equal(q.where.startAt[Op.lte].getTime(), now.getTime()+24*60*60000); assert.equal(q.include[0].where.isActive, true); return sessions } },
    Enrollment: { async findAll(q) { assert.deepEqual(q.where.CourseId.sort(), standalone?[1]:[1, 2]); return rows.filter(r => q.where.CourseId.includes(r.CourseId)) } },
    Attend: {}, MakeupLesson: { async findAll(q) { assert.deepEqual(q.where.TargetCalendarId, [11]); assert.equal(q.where.state, 'scheduled'); assert.deepEqual(q.include[0].where.status, ['excused','absent']); return [{ TargetCalendarId: 11, Attend: { StudentId: 33, status:'excused' } }, {TargetCalendarId:11, Attend:{StudentId:34,status:'absent'}}, {TargetCalendarId:11,unexcusedApproved:true,Attend:{StudentId:35,status:'absent'}}] } },
    Student: { async findAll(q) { assert.equal(q.where.status, 1); return q.where.id.filter(id => id !== 32).map(id => ({ id })) } }
  })
  return { get, calls }
}
test('teacher sees own current class and future/current substitute roster only, including scheduled makeup', async () => {
  const s = await fixture().get(viewer, now)
  assert.deepEqual(studentIds(s), [21, 31, 33, 35]); assert.deepEqual(studentIds(s, 1), [21]); assert.deepEqual(studentIds(s, 2), [31, 33, 35])
  assert.deepEqual(studentCourseIds(s, 33), [2]); assert.equal(canReadStudent(s, 41), false); assert.equal(canReadStudent(s, 32), false)
  assert.equal(require('../policies/studentAccess').studentAccess(s,21),'owner'); assert.equal(require('../policies/studentAccess').studentAccess(s,31),'session');
  assert.equal(canReadCourseRoster(s, 2), true); assert.equal(canReadCourseRoster(s, 3), false)
})
test('disabled accounts and missing/ambiguous teacher identity have no access', async () => {
  const f = fixture(); assert.equal(canReadStudent(await f.get({ ...viewer, isActive: false }, now), 21), false); assert.deepEqual(f.calls, [])
  for (const teachers of [[], [{ id: 7 }, { id: 8 }]]) {
    const scope = await fixture({ teachers }).get(viewer, now)
    assert.deepEqual(studentIds(scope), []); assert.equal(scope.teacherId, null)
  }
})
test('only an effective administrator bypasses student scope', async () => {
  const f = fixture(); const scope = await f.get({ ...viewer, isAdmin: true }, now)
  assert.equal(canReadStudent(scope, 999), true); assert.deepEqual(f.calls, [])
  assert.equal(canReadStudent(await f.get({ ...viewer, isAdmin: true, isActive: false }, now), 999), false)
})
test('ambiguous, future, ended or missing-date enrollment is not silently granted', () => {
  const rows = [enroll(1, 1), enroll(1, 1), enroll(1, 2, { startsOn: null }), enroll(1, 3, { startsOn: '2026-11-27' }), enroll(1, 4, { status: 'ended', endsOn: '2026-11-26' }), enroll(2, 1)]
  assert.deepEqual(eligiblePairs(rows, '2026-11-26').map(r => [r.CourseId, r.StudentId]), [[2, 1]])
})

const { createProfilePhoto } = require('../middlewares/profilePhoto')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const filename = '12345678-1234-4123-8123-123456789abc.png'
function response() { return { code: 200, sendStatus(code) { this.code = code; return this }, set(headers) { this.headers = headers; return this }, type(type) { this.mime = type; return this }, send(data) { this.data = data; return this } } }
test('photo direct URL checks ownership and rejects non-generated names before DB access', async () => {
  let calls = 0
  const serve = createProfilePhoto({ Student: { async findOne(q) { calls++; assert.deepEqual(q.where.id, [21]); return null } }, Teacher: { async findOne(q) { calls++; assert.equal(q.where.UserId, 5); return null } }, resourceScope: async () => ({ admin: false, pairs: [{ StudentId: 21 }] }), getStorageConfig() { throw Error('must not open unauthorized file') } })
  for (const name of ['../secret.png', 'secret.txt', 'abc.png']) { const res = response(); await serve({ user: viewer, params: { filename: name } }, res); assert.equal(res.code, 404) }
  assert.equal(calls, 0)
  const res = response(); await serve({ user: viewer, params: { filename } }, res); assert.equal(res.code, 404); assert.equal(calls, 2)
})
test('authorized photo returns private no-store and rejects missing file/symlink', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'photo-scope-')); t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const bytes = Buffer.from('89504e470d0a1a0a', 'hex')
  await fs.writeFile(path.join(dir, filename), bytes)
  const serve = createProfilePhoto({ Student: { async findOne() { return { id: 21 } } }, Teacher: { async findOne() { return null } }, resourceScope: async () => ({ admin: false, pairs: [{ StudentId: 21 }] }), getStorageConfig: () => ({ uploadDir: dir }) })
  const req = { user: viewer, params: { filename } }
  const res = response(); await serve(req, res); assert.equal(res.code, 200); assert.deepEqual(res.data, bytes); assert.equal(res.headers['Cache-Control'], 'private, no-store')
  await fs.unlink(path.join(dir, filename)); const missing = response(); await serve(req, missing); assert.equal(missing.code, 404)
  await fs.writeFile(path.join(dir, 'other.png'), bytes); await fs.symlink(path.join(dir, 'other.png'), path.join(dir, filename)); const symlink = response(); await serve(req, symlink); assert.equal(symlink.code, 404)
})

test('standalone substitute gets only assigned makeup students, not anchor class roster',async()=>{
 const s=await fixture({standalone:true}).get(viewer,now);assert.deepEqual(studentIds(s),[21,33,35]);assert.equal(canReadCourseRoster(s,2),false);assert.equal(canReadStudent(s,31),false);assert.equal(canReadStudent(s,33),true)
})
