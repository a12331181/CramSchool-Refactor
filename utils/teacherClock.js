const { getTaipeiDate } = require('./date')
const TYPES = Object.freeze(['clock_in', 'break_start', 'break_end', 'clock_out'])
const LABELS = Object.freeze({ clock_in: '上班', break_start: '休息開始', break_end: '休息結束', clock_out: '下班' })
const NEXT = { off: { clock_in: 'working' }, working: { break_start: 'resting', clock_out: 'off' }, resting: { break_end: 'working' } }
// 不推定缺卡、預定休息或跨日配對；異常日不提供可核薪總時數。
function analyzeEvents(events, day) {
  let state = 'off', start = null, previous = -Infinity, invalid = false
  const intervals = [], issues = []
  for (const event of events) {
    const date = new Date(event.occurredAt), t = date.getTime()
    const next = NEXT[state]?.[event.kind]
    if (event.flags?.includes('INVALID_SEQUENCE') || !Number.isFinite(t) || getTaipeiDate(date) !== day || t <= previous || !next) {
      issues.push({ eventId: event.id ?? null, code: 'INVALID_SEQUENCE' }); invalid = true
      continue
    }
    previous = t
    if (next === 'working') start = t
    if (state === 'working') intervals.push({ startAt: new Date(start).toISOString(), endAt: date.toISOString() })
    state = next
  }
  if (state !== 'off') issues.push({ code: 'OPEN_INTERVAL' })
  const complete = events.length > 0 && !invalid && state === 'off'
  return { state, complete, issues, intervals: complete ? intervals : [], durationMs: complete ? intervals.reduce((sum, r) => sum + Date.parse(r.endAt) - Date.parse(r.startAt), 0) : null }
}
module.exports = { TYPES, LABELS, analyzeEvents }
