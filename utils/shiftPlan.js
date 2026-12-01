const { validDate, effectivePolicy } = require('./workPolicy')
const { getTaipeiMonthRange } = require('./date')
const { MODES } = require('../constants/workPolicy')
const DAY_MS = 86400000
function addDays(day, count) {
  if (!validDate(day) || !Number.isSafeInteger(count)) throw Error('Invalid work date.')
  return new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10)
}
const weekday = day => new Date(`${day}T00:00:00Z`).getUTCDay()
function minute(text, allowEnd = false) {
  if (allowEnd && text === '24:00') return 1440
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) return NaN
  return Number(text.slice(0, 2)) * 60 + Number(text.slice(3))
}
const validMinute = n => Number.isInteger(n) && n >= 0 && n <= 1440
function validIntervals(segments) {
  if (!Array.isArray(segments) || segments.length > 12) return false
  let prior = 0
  for (const s of segments) {
    if (!s || !validMinute(s.start) || !validMinute(s.end) || s.start < prior || s.start >= s.end || !Array.isArray(s.breaks) || s.breaks.length > 12) return false
    let breakEnd = s.start
    for (const b of s.breaks) {
      if (!b || !validMinute(b.start) || !validMinute(b.end) || b.start < breakEnd || b.start >= b.end || b.end > s.end) return false
      breakEnd = b.end
    }
    prior = s.end
  }
  return true
}
function validWeek(week, mode) {
  return Array.isArray(week) && week.length === 7 && week.every(validIntervals) &&
    (mode === MODES.FIXED ? week.some(day => day.length) : mode === MODES.FLEXIBLE)
}
function parseDay(text) {
  if (typeof text !== 'string' || text.length > 1024) return null
  if (!text.trim()) return []
  const range = text => {
    const match = /^(\d\d:\d\d)-(\d\d:\d\d)$/.exec(text)
    return match ? { start: minute(match[1]), end: minute(match[2], true) } : null
  }
  const segments = []
  for (const piece of text.split(',')) {
    const [shift, ...breaks] = piece.trim().split('/')
    const interval = range(shift)
    if (!interval) return null
    const parsed = breaks.map(range)
    if (parsed.some(b => !b)) return null
    segments.push({ ...interval, breaks: parsed.sort((a, b) => a.start - b.start) })
  }
  segments.sort((a, b) => a.start - b.start)
  return validIntervals(segments) ? segments : null
}
function parseWeek(body) {
  return Array.from({ length: 7 }, (_, i) => parseDay(body?.[`day${i}`]))
}
function displayDay(segments) {
  const time = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  const range = s => `${time(s.start)}-${time(s.end)}`
  return segments.map(s => [range(s), ...s.breaks.map(range)].join('/')).join(', ')
}
function monthWindow(month) {
  if (typeof month !== 'string' || !/^(?:20\d\d|21\d\d)-(0[1-9]|1[0-2])$/.test(month)) return null
  const range = getTaipeiMonthRange(month)
  return range && { start: range.monthStart, end: addDays(range.nextMonthStart, -1) }
}
function workerHorizon(today) {
  const range = getTaipeiMonthRange(today.slice(0, 7))
  return monthWindow(range.nextMonthStart.slice(0, 7)).end
}
// 每日資料即使沒有班次也保留，讓人工調整及新政策不會被自動生成覆蓋。
function planDays({ policy, template, policies, existing, start, end }) {
  if (!validWeek(template.week, policy.mode) || !validDate(template.startsOn)) throw Error('Invalid stored shift template.')
  const rows = [], mismatches = []
  const seen = new Map(existing.map(row => [row.workDate, row]))
  for (let day = start; day <= end; day = addDays(day, 1)) {
    if (day < template.startsOn || effectivePolicy(policies, day)?.id !== policy.id) continue
    const prior = seen.get(day)
    if (prior) {
      if (prior.TeacherWorkPolicyId !== policy.id) mismatches.push(day)
      continue
    }
    rows.push({ TeacherId: policy.TeacherId, TeacherWorkPolicyId: policy.id, ShiftTemplateId: template.id, workDate: day, segments: template.week[weekday(day)], source: 'template', version: 0 })
  }
  return { rows, mismatches }
}
module.exports = { addDays, validIntervals, validWeek, parseDay, parseWeek, displayDay, monthWindow, workerHorizon, planDays }
