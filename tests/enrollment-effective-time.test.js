const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { getSessionEnrollmentState: state, getConfirmedSessionEnrollment: confirmed, getMonthEnrollmentState: month, assertEnrollmentUtc } = require('../services/courseSessionEnrollmentRules')
const { parseTaipeiDateTime: at, getTaipeiMonthRange, getTaipeiDate } = require('../utils/date')
const day = '2026-12-01'
const time = t => at(`${day}T${t}`)
const row = (extra = {}) => ({ id: 1, startsOn: day, endsOn: null, startsAt: null, endsAt: null, status: 'active', ...extra })
test('new enrollment is eligible from exact start, not earlier that day', () => {
  const r = row({ startsAt: time('16:15') })
  assert.equal(state(r, time('16:00')), 'outside')
  assert.equal(state(r, time('16:15')), 'eligible')
  assert.equal(state(r, time('17:00')), 'eligible')
  assert.equal(state(r, day), 'review')
})
test('withdrawal retains sessions already started, excludes exact end and later; rejoin selects correct enrollment', () => {
  const old = row({ startsAt: time('09:00'), endsOn: day, endsAt: time('16:15'), status: 'ended' })
  const next = row({ id: 2, startsAt: time('16:30') })
  assert.equal(confirmed([old, next], time('16:00')).id, 1)
  assert.equal(confirmed([old, next], time('16:15')), null)
  assert.equal(confirmed([old, next], time('16:30')).id, 2)
  assert.equal(confirmed([old, next], day), null)
})
test('legacy date-only boundaries remain unchanged; no synthetic timestamp is persisted', () => {
  const r = row({ startsOn: '2026-11-30', endsOn: day, status: 'ended' })
  assert.equal(state(r, at('2026-11-30T23:59')), 'eligible')
  assert.equal(state(r, time('00:00')), 'outside')
  assert.equal(state(row(), time('00:00')), 'eligible')
  assert.equal(state(row(), day), 'eligible')
  assert.equal(state(row({ startsOn: null }), time('16:00')), 'review')
  assert.equal(confirmed([row(), row({ id: 2, startsOn: null })], time('16:00')), null)
})
test('invalid precise date, reverse interval and ambiguous overlapping records fail closed', () => {
  assert.equal(state(row({ startsAt: at('2026-11-30T15:00') }), time('16:00')), 'review')
  assert.equal(state(row({ startsAt: time('16:00'), endsAt: time('15:00'), endsOn: day, status: 'ended' }), time('16:00')), 'review')
  assert.equal(confirmed([row(), row({ id: 2 })], time('16:00')), null)
})
test('monthly membership handles exact same-day periods and Taipei month boundaries without repricing issued bills', () => {
  const range = getTaipeiMonthRange('2026-12')
  const r = row({ startsAt: time('15:00'), endsOn: day, endsAt: time('16:00'), status: 'ended' })
  assert.equal(month(r, range), 'in_month')
  assert.equal(month({ ...r, endsAt: r.startsAt }, range), 'outside_month')
  assert.equal(month(row({ startsOn: '2026-11-01', endsOn: day, status: 'ended' }), range), 'outside_month')
  assert.equal(month(row({ startsOn: '2027-01-01', startsAt: at('2027-01-01T00:00') }), range), 'outside_month')
})
test('migration is nullable, no history update; partial DDL resumes and unexpected type stops', async () => {
  const migration = require('../migrations/20261126010700-add-enrollment-effective-times')
  const calls = []
  const q = { sequelize: { options: { timezone: '+00:00' } }, describeTable: async () => ({ startsAt: { type: 'DATETIME(3)', allowNull: true } }), addColumn: async (...args) => calls.push(args) }
  await migration.up(q, { DATE: precision => `DATETIME(${precision})` })
  assert.deepEqual(calls, [['Enrollments', 'endsAt', { type: 'DATETIME(3)', allowNull: true }]])
  q.describeTable = async () => ({ startsAt: { type: 'DATE', allowNull: true } })
  await assert.rejects(migration.up(q, {}), /Unexpected/)
  await assert.rejects(migration.down(), /preserved/)
  assert.throws(() => assertEnrollmentUtc({ options: { timezone: '+08:00' } }), /UTC/)
})
function load(name, models, deps = {}) {
  const file = require.resolve('../services/' + name); delete require.cache[file]; const original = Module._load
  const Op = Object.fromEntries(['gt','gte','lt','lte','in','ne','or','and'].map(k => [k, Symbol(k)]))
  Module._load = function (request, parent, ...rest) {
    if (request === 'sequelize') return { Op }
    if (parent?.filename === file) { if (request === '../models') return models; if (Object.hasOwn(deps, request)) return deps[request] }
    return original.call(this, request, parent, ...rest)
  }
  try { return require(file) } finally { Module._load = original; delete require.cache[file] }
}
test('selection and withdrawal persist precise instant under schedule lock', async () => {
  const calls = [], tx = { LOCK: { UPDATE: 'UPDATE' } }; let membership = null
  const service = load('enrollmentService', {
    sequelize: { options: { timezone: '+00:00' }, transaction: fn => fn(tx), query: async (sql, opts) => { assert.equal(opts.transaction, tx); calls.push('lock'); return [[{ id: 1 }]] } },
    Student: { findByPk: async () => ({ status: 1 }) }, Course: { findByPk: async () => ({ isActive: true }) },
    Enrollment: { findOne: async q => q.where.id ? membership : null,
      create: async (v, opts) => { assert.equal(opts.transaction, tx); calls.push('create'); membership = { ...v, update: async (u, o) => { assert.equal(o.transaction, tx); calls.push('end'); Object.assign(membership, u) } } } }
  })
  assert.equal((await service.addEnrollment({ studentId: 1, courseId: 2 })).created, true)
  assert.ok(membership.startsAt instanceof Date); assert.equal(membership.startsOn, getTaipeiDate(membership.startsAt))
  assert.equal((await service.removeEnrollment({ studentId: 1, courseId: 2, enrollmentId: 3 })).removed, true)
  assert.ok(membership.endsAt >= membership.startsAt); assert.equal(membership.endsOn, getTaipeiDate(membership.endsAt))
  assert.deepEqual(calls, ['lock', 'create', 'lock', 'end'])
})
test('tuition session preview uses exact eligibility, not the date alone', async () => {
  const { getTuitionPreview } = load('tuitionPricingService', {
    sequelize: { options: { timezone: '+00:00' } },
    Enrollment: { findAll: async () => [row({ startsAt: time('16:15') })] },
    Course: { findByPk: async () => ({ id: 1, type: '依堂數計費', price: 500 }) }, Attend: { findAll: async () => [] },
    Calendar: { findAll: async () => [15,17].map(hour => ({ id: hour, startAt: time(`${hour}:00`), endAt: time(`${hour}:59`), status: 'scheduled' })), count: async () => 0 }
  })
  const result = await getTuitionPreview({ courseId: 1, studentId: 2, billingMonth: '2026-12' })
  assert.equal(result.ok, true); assert.deepEqual(result.calendars.map(c => c.id), [17]); assert.equal(result.billableCount, 1); assert.equal(result.baseAmount, 500)
})
test('attendance roster uses exact start to exclude late joiners and retain students withdrawn during class', async () => {
  const session = { id: 5, CourseId: 1, TeacherId: 8, startAt: time('16:00'), endAt: time('17:00'), status: 'scheduled', Teacher: { UserId: 9 }, Course: { id: 1, isActive: true } }
  const membership = [row({ StudentId: 1, startsAt: time('15:00'), status: 'ended', endsOn: day, endsAt: time('16:15') }), row({ StudentId: 2, startsAt: time('16:15') }), row({ StudentId: 3, startsOn: null })]
  const { getAttendanceRoster } = load('attendanceService', {
    User: { findByPk: async () => ({ id: 9, isAdmin: true, isActive: true }) },
    Calendar: { findOne: async () => session }, Course: {}, Teacher: {},
    Enrollment: { findAll: async () => membership },
    Student: { findAll: async q => { const ids = q.where.id[Object.getOwnPropertySymbols(q.where.id)[0]]; assert.deepEqual(ids, [1, 3]); return ids.map(id => ({ id })) } },
    MakeupLesson: { findAll: async () => [] },
    Attend: { findAll: async () => [{ id: 11, StudentId: 1, EnrollmentId: 1, status: 'present' }] }
  }, { './teacherService': {} })
  const result = await getAttendanceRoster({ courseId: 1, calendarId: 5, userId: 9 })
  assert.equal(result.pendingCount, 1); assert.deepEqual(result.students.map(r => [r.id, r.hasAttend, r.needsEnrollmentReview]), [[1,true,false],[3,false,true]])
})
test('student timetable same-day eligibility uses startAt, legacy date-only sessions do not guess precise boundary', async () => {
  const session = (id, startAt, endAt) => ({ id, CourseId: 1, startAt, endAt, status: 'scheduled', Course: { name: 'A' } })
  const { getSchedule } = load('timetableService', {
    Calendar: { findAll: async q => q.where.date ? [{ id: 3, CourseId: 1, date: day, startAt: null, endAt: null }] : [session(1,time('15:00'),time('16:00')),session(2,time('17:00'),time('18:00'))] },
    Course: {}, Classroom: {}, Teacher: {}, Student: {}, Attend: {}, Enrollment: { findAll: async () => [row({ CourseId: 1, startsAt: time('16:15') })] }
  }, { './makeupService': { getStudentMakeupIds: async () => new Set() } })
  const result = await getSchedule({ day, mode: 'day', studentId: 1 })
  assert.deepEqual(result.sessions.map(r => r.id), [2]); assert.deepEqual(result.legacy, [])
})
