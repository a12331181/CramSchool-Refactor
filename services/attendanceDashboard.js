const { groupSummary, summarize } = require('./studentAttendanceAnalysisRules')
const compareRisk = (a,b) => Number(b.risk)-Number(a.risk) || (b.absenceRate ?? -1)-(a.absenceRate ?? -1) || a.id-b.id

// Expose aggregates only. Raw attendance and compensation evidence stay in the calculation layer.
function buildDashboard(rows, alerts, {month, periodStart, periodEnd}) {
  const crossMonth = periodStart.slice(0,7) !== periodEnd.slice(0,7)
  const groups = (idKey, nameKey) => {
    const byId = new Map(groupSummary(rows,idKey,nameKey).map(row=>[row.id,{...row,risk:false}]))
    for (const alert of alerts) {
      const id = alert[idKey]
      // A trailing streak can originate before the selected period. Include it without inventing sessions.
      if (!byId.has(id)) byId.set(id,{id,name:alert[nameKey],...summarize([]),risk:true})
      byId.get(id).risk = true
    }
    return [...byId.values()].sort(compareRisk)
  }
  const totals = summarize(rows)
  return {month,periodStart,periodEnd,crossMonth,totals,pending:totals.review+totals.unknown+totals.pendingMark+totals.awaitingCompletion,
    riskCount:new Set(alerts.map(a=>a.studentId)).size,
    alerts:alerts.slice().sort((a,b)=>Number(b.consecutive)-Number(a.consecutive)||(b.absenceRate??-1)-(a.absenceRate??-1)||a.studentId-b.studentId||a.courseId-b.courseId),
    studentTotals:groups('studentId','studentName'),courseTotals:groups('courseId','courseName'),
    trend:crossMonth ? groupSummary(rows.map(r=>({...r,monthKey:r.day.slice(0,7)})),'monthKey','monthKey').sort((a,b)=>a.name.localeCompare(b.name)) : []}
}
module.exports={buildDashboard}
