// 半開區間 [startAt, endAt)：首尾相接不算衝堂。
function overlapWhere(Op, { startAt, endAt }) {
  return { startAt: { [Op.lt]: endAt }, endAt: { [Op.gt]: startAt } }
}
function overlaps(a, b) {
  return a.startAt instanceof Date && a.endAt instanceof Date && b.startAt instanceof Date && b.endAt instanceof Date &&
    a.startAt < a.endAt && b.startAt < b.endAt && a.startAt < b.endAt && a.endAt > b.startAt
}
function blockedDates(slots, conflicts) {
  return [...new Set(slots.filter(slot => conflicts.some(other => overlaps(slot, other))).map(slot => slot.date))].sort()
}
module.exports = { overlapWhere, overlaps, blockedDates }
