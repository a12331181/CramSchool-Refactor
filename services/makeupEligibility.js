// 曠課的補課資格必須有明確管理員例外核准，不從歷史狀態推定。
function isMakeupSource(makeup) {
  return makeup?.Attend?.status === 'excused' || (makeup?.Attend?.status === 'absent' && (makeup.unexcusedApproved === true || makeup.unexcusedApproved === 1))
}
module.exports = { isMakeupSource }
