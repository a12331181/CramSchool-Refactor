const test = require('node:test')
const assert = require('node:assert/strict')
const { parseTaipeiDateTime } = require('../utils/date')
const { sessionDuration, isAllowedSessionDuration } = require('../utils/sessionDuration')
const start = parseTaipeiDateTime('2026-12-01T15:00')
test('new sessions accept only exact 60, 90, 120 elapsed minutes', () => {
  for (const minutes of [60, 90, 120]) assert.equal(isAllowedSessionDuration(start, new Date(+start + minutes * 60000)), true)
  for (const minutes of [-60, 0, 59, 61, 75, 119, 121, 180, 60.5]) assert.equal(isAllowedSessionDuration(start, new Date(+start + minutes * 60000)), false)
})
test('Taipei midnight does not change elapsed duration', () => {
  assert.equal(sessionDuration(parseTaipeiDateTime('2026-12-01T23:30'), parseTaipeiDateTime('2026-12-02T01:00')), 90)
  assert.equal(isAllowedSessionDuration(null, start), false)
  assert.equal(isAllowedSessionDuration(start, new Date(NaN)), false)
})
