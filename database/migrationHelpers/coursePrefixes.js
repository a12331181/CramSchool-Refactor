// 僅依現有合法編號與流水號高水位建主檔；不重新發放歷史課程編號。
function planCoursePrefixes(courses, counters) {
  const plan = new Map()
  const put = (code, lastNumber) => plan.set(code, Math.max(plan.get(code) ?? 0, lastNumber))
  for (const { scope, lastNumber } of counters) {
    const match = /^course:([A-Z]{2})001$/.exec(scope)
    const n = Number(lastNumber)
    if (!match || lastNumber == null || !Number.isInteger(n) || n < 0 || n > 9999) throw new Error('Invalid course reference counter; review before migration.')
    put(match[1], n)
  }
  for (const { courseNo } of courses) {
    if (courseNo == null) continue
    const match = /^([A-Z]{2})001(\d{4})$/.exec(courseNo)
    if (!match || Number(match[2]) === 0) throw new Error('Invalid historical course number; review before migration.')
    put(match[1], Number(match[2]))
  }
  return [...plan].sort(([a], [b]) => a.localeCompare(b)).map(([code, lastNumber]) => ({ code, lastNumber }))
}
module.exports = { planCoursePrefixes }
