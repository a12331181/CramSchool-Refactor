const test = require('node:test')
const assert = require('node:assert/strict')
const { readUnsignedInteger, readPositiveId, readNonNegativeInt32 } = require('../utils/formNumbers')
const { isTaipeiDateKey, getTaipeiMonthRange } = require('../utils/date')
const { getPageOffset } = require('../utils/pagination')

test('unsigned input rejects coercion, overflow and non-decimal strings', () => {
  for (const value of [undefined, null, 1, [], ['1'], {}, '', ' ', '+1', '-1', '1e2', '0x10', '1.2', '1\n', '9007199254740992', '9'.repeat(400)]) {
    assert.ok(Number.isNaN(readUnsignedInteger(value)), String(value))
  }
  assert.equal(readUnsignedInteger('0'), 0)
  assert.equal(readUnsignedInteger('9007199254740991'), Number.MAX_SAFE_INTEGER)
})

test('IDs and versions use signed INT boundaries without imposing money limits', () => {
  for (const value of ['0', '01', '2147483648', '1e1', ['1']]) assert.ok(Number.isNaN(readPositiveId(value)))
  assert.equal(readPositiveId('2147483647'), 2147483647)
  assert.equal(readNonNegativeInt32('0'), 0)
  assert.ok(Number.isNaN(readNonNegativeInt32('2147483648')))
  assert.equal(readUnsignedInteger('100001'), 100001)
})

test('date keys reject impossible dates and validate leap years', () => {
  for (const value of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00', '2026-1-01', ['2026-01-01']]) assert.equal(isTaipeiDateKey(value), false)
  assert.equal(isTaipeiDateKey('2024-02-29'), true)
  assert.equal(isTaipeiDateKey('2026-11-26'), true)
})

test('month range preserves Taipei business boundaries across year end', () => {
  const range = getTaipeiMonthRange('2026-12')
  assert.equal(range.monthStartAt.toISOString(), '2026-11-30T16:00:00.000Z')
  assert.equal(range.nextMonthStartAt.toISOString(), '2026-12-31T16:00:00.000Z')
  for (const value of ['2026-13', '2026-1', ['2026-12'], '0000-01']) assert.equal(getTaipeiMonthRange(value), null)
})

test('pagination rejects unsafe page offsets and preserves default', () => {
  assert.deepEqual(getPageOffset(undefined, 20), { page: 1, offset: 0 })
  assert.deepEqual(getPageOffset('2', 20), { page: 2, offset: 20 })
  for (const value of ['01', '0', '9007199254740991', ['1']]) assert.equal(getPageOffset(value, 20), null)
})
