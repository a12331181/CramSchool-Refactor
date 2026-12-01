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
    const date = parseTaipeiDateTime(`${day}T${time}`)
    if (!date) return null
    events.push({ kind, occurredAt: date.toISOString() })
  }
  return analyzeEvents(events, day).complete ? events : null
}
function effectiveDay(raw, corrections, day) {
  // 查詢需依 id 升序；每個已核准版本永久保留。
  const latest = corrections.filter(c => c.status === 'approved').at(-1)
  const events = latest ? latest.proposedEvents : raw
  const basis = digestOrderedRequest([raw.map(e => [e.id,e.kind,new Date(e.occurredAt).toISOString()]), latest?.id ?? null])
  return { events, basis, correctionId: latest?.id ?? null, analysis: analyzeEvents(events, day) }
}
const proposalText = events => events.map(e => `${e.kind} ${formatTaipeiDateTime(new Date(e.occurredAt)).slice(-5)}`).join('\n')
module.exports = { parseProposal, effectiveDay, proposalText }
