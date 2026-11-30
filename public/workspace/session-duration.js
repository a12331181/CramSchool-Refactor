// 日期輸入代表台北牆上時間；用 UTC 作純日期算術，避免瀏覽器所在地時區影響。
const allowed = new Set([60, 90, 120])
function toMinutes(value, timeOnly) {
  if (timeOnly) {
    if (!/^\d{2}:\d{2}$/.test(value)) return NaN
    const [h, m] = value.split(':').map(Number)
    return h * 60 + m
  }
  return Date.parse(value + ':00Z') / 60000
}
function addMinutes(value, minutes, timeOnly) {
  const end = toMinutes(value, timeOnly) + minutes
  if (!Number.isFinite(end) || (timeOnly && end >= 1440)) return ''
  return timeOnly ? `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}` : new Date(end * 60000).toISOString().slice(0, 16)
}
for (const form of document.querySelectorAll('form[data-session-duration]')) {
  const start = form.querySelector('[name="startAt"], [name="startTime"]')
  const end = form.querySelector('[name="endAt"], [name="endTime"]')
  if (!start || !end) continue
  const timeOnly = start.type === 'time'
  const original = toMinutes(end.value, timeOnly) - toMinutes(start.value, timeOnly)
  let duration = allowed.has(original) ? original : Number(form.dataset.sessionDuration)
  if (!allowed.has(duration)) duration = 60
  start.addEventListener('change', () => { end.value = addMinutes(start.value, duration, timeOnly) })
  end.addEventListener('change', () => {
    const selected = toMinutes(end.value, timeOnly) - toMinutes(start.value, timeOnly)
    if (allowed.has(selected)) duration = selected
  })
}
