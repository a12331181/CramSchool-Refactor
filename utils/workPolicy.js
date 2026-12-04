const { MODES } = require('../constants/workPolicy')
const { isTaipeiDateKey } = require('./date')
const validId = id => Number.isSafeInteger(id) && id > 0 && id <= 2147483647
const validDate = value => typeof value === 'string' && /^(?:20\d\d|21\d\d)-\d\d-\d\d$/.test(value) && isTaipeiDateKey(value)
// 容許時間僅供提醒，並不調整實際工時。0 為預設，1440 為分鐘欄位技術界線。
const validTolerance = value => Number.isSafeInteger(value) && value >= 0 && value <= 1440
function effectivePolicy(policies, day) {
  if (!validDate(day)) return null
  return policies.reduce((current, policy) => validDate(policy.effectiveOn) && policy.effectiveOn <= day && (!current || policy.effectiveOn > current.effectiveOn) ? policy : current, null)
}
const permitsClock = (policies, day) => [MODES.FIXED, MODES.FLEXIBLE].includes(effectivePolicy(policies, day)?.mode)
function validatePolicy(input, today, latest) {
  if (!validDate(today) || !validDate(input?.effectiveOn) || !Object.values(MODES).includes(input.mode) ||
      !validTolerance(input.lateTolerance) || !validTolerance(input.earlyTolerance)) return 'INVALID_POLICY'
  // 第一筆允許今天開始；後續只新增未來版本，避免變更已發生日期的制度。
  if (input.effectiveOn < today || (latest && (input.effectiveOn <= today || input.effectiveOn <= latest.effectiveOn))) return 'POLICY_DATE_CONFLICT'
  return null
}
module.exports = { validId, validDate, validTolerance, effectivePolicy, permitsClock, validatePolicy }
