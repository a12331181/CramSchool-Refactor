const { parseTaipeiDateTime, getTaipeiDate } = require('./date')

function diaryDateRange(date) {
  const start = parseTaipeiDateTime(`${date}T00:00`)
  if (!start) return null
  const end = new Date(start.getTime() + 86400000)
  return { start, end }
}

function uniqueEndedSession(rows, date, now = new Date()) {
  if (rows.length !== 1) return null
  const row = rows[0]
  if (!['scheduled', 'completed'].includes(row.status) || !(row.startAt instanceof Date) || !(row.endAt instanceof Date) ||
      !Number.isFinite(row.startAt.getTime()) || !Number.isFinite(row.endAt.getTime()) || row.startAt >= row.endAt || row.endAt > now ||
      getTaipeiDate(row.startAt) !== date) return null
  return row
}

module.exports = { diaryDateRange, uniqueEndedSession }
