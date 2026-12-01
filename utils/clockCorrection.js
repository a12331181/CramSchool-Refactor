const { analyzeEvents, TYPES } = require('./teacherClock')
const { parseTaipeiDateTime, formatTaipeiDateTime } = require('./date')
const { digestOrderedRequest } = require('./writeRequest')
function parseProposal(text, day) {
  if (typeof text !== 'string' || text.length > 4096) return null
  const lines = text.trim().split(/\r?\n/)
  if (lines.length > 48) return null
  const events = []
  for (const line of lines) {
    const [kind, time, extra] = line.trim().split(/\s+/)
    if (extra !== undefined || !TYPES.includes(kind)) return null
    const match = /^(\d{2}:\d{2})(?::([0-5]\d)(?:\.(\d{3}))?)?$/.exec(time ?? '')
    if (!match) return null
    const date = parseTaipeiDateTime(`${day}T${match[1]}`)
    if (!date) return null
    date.setTime(date.getTime() + Number(match[2] ?? 0) * 1000 + Number(match[3] ?? 0))
    events.push({ kind, occurredAt: date.toISOString() })
  }
  return analyzeEvents(events, day).complete ? events : null
}
function effectiveDay(raw, corrections, day) {
  // 查詢需依 id 升序；每個已核准版本永久保留。
  const approved = corrections.filter(c => c.status === 'approved')
  const latest = approved.at(-1)
  const events = latest ? latest.proposedEvents : raw
  const rawEvidence = raw.map(e => [e.id,e.kind,new Date(e.occurredAt).toISOString()])
  const basis = digestOrderedRequest([rawEvidence, latest?.id ?? null])
  let analysis = analyzeEvents(events, day)
  // 若時間回撥或另行匯入原始事件，不可讓舊核准版本掩蓋新增證據。
  if (latest && latest.basis !== digestOrderedRequest([rawEvidence, approved.at(-2)?.id ?? null])) {
    analysis = { ...analysis, complete: false, intervals: [], durationMs: null, issues: [...analysis.issues, { code: 'CORRECTION_SOURCE_CHANGED' }] }
  }
  return { events, basis, correctionId: latest?.id ?? null, analysis }
}
function preciseTime(value) {
  const date = new Date(value)
  return `${formatTaipeiDateTime(date)}:${String(date.getUTCSeconds()).padStart(2,'0')}.${String(date.getUTCMilliseconds()).padStart(3,'0')}`
}
const proposalText = events => events.map(e => `${e.kind} ${preciseTime(e.occurredAt).slice(11)}`).join('\n')
module.exports = { parseProposal, effectiveDay, proposalText, preciseTime }
