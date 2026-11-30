const test = require('node:test')
const assert = require('node:assert/strict')
const { planCoursePrefixes } = require('../database/migrationHelpers/coursePrefixes')
const Module = require('node:module')
test('course prefix migration preserves historical nulls and high-water marks, including deleted courses', () => {
  const courses = [{ courseNo: 'MA0010015' }, { courseNo: 'CR0010001' }, { courseNo: null }]
  const counters = [{ scope: 'course:MA001', lastNumber: 40 }, { scope: 'course:EN001', lastNumber: 9 }]
  assert.deepEqual(planCoursePrefixes(courses, counters), [{ code: 'CR', lastNumber: 1 }, { code: 'EN', lastNumber: 9 }, { code: 'MA', lastNumber: 40 }]); assert.equal(courses[2].courseNo, null)
})
test('invalid existing number or counter blocks migration', () => {
  for (const courseNo of ['MA0020015', 'ma0010015', 'MA0010000', '']) assert.throws(() => planCoursePrefixes([{ courseNo }], []))
  for (const counter of [{ scope: 'course:MA002', lastNumber: 3 }, { scope: 'course:MA001', lastNumber: 10000 }]) assert.throws(() => planCoursePrefixes([], [counter]))
})
function serviceFixture(prefix) {
  const tx = { LOCK: { UPDATE: 'UPDATE', SHARE: 'SHARE' } }; const calls = []
  const models = { sequelize: { transaction: fn => fn(tx) }, CoursePrefix: { findOne: async opts => { calls.push(opts); return prefix } }, Teacher: { findOne: async () => ({ id: 2 }) }, Course: { create: async (data, opts) => { calls.push(data); assert.equal(opts.transaction, tx); return { id: 1 } } } }
  const file = require.resolve('../services/courseService'); const original = Module._load; delete require.cache[file]
  Module._load = function (name, parent, ...args) { if (parent?.filename === file) { if (name === '../models') return models; if (name === 'sequelize') return {}; if (name === './teacherService') return {}; if (name === './referenceNumberService') return { allocateCourseNo: async (code, t) => { assert.equal(t, tx); calls.push(code); return code + '0010041' }, ReferenceNumberExhaustedError: class extends Error {} } } return original.call(this, name, parent, ...args) }
  let svc; try { svc = require(file) } finally { Module._load = original; delete require.cache[file] }
  return { calls, create: () => svc.createCourse({ name: '數學', coursePrefix: 'MA', time: '60', type: '依月計費', price: 0, teacherId: 2 }) }
}
test('only registered active prefix allocates number under transaction lock', async () => {
  const f = serviceFixture({ id: 1 }); assert.equal((await f.create()).courseNo, 'MA0010041'); assert.deepEqual(f.calls[0].where, { code: 'MA', isActive: true }); assert.equal(f.calls[0].lock, 'UPDATE'); assert.equal(f.calls[1], 'MA')
  const g = serviceFixture(null); assert.equal((await g.create()).reason, 'COURSE_PREFIX_UNAVAILABLE'); assert.equal(g.calls.length, 1)
})
