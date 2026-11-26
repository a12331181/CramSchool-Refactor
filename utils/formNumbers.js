const MAX_SIGNED_INT = 2147483647

function readUnsignedInteger(value) {
  if (typeof value !== 'string' || value === '' || /\D/.test(value)) return NaN
  const number = Number(value)
  return Number.isSafeInteger(number) ? number : NaN
}

// 目前核心 ID 與 version 欄位為 MySQL signed INT；金額限制另由領域規則決定。
function readNonNegativeInt32(value) {
  const number = readUnsignedInteger(value)
  return number <= MAX_SIGNED_INT ? number : NaN
}

function readPositiveId(value) {
  const number = readNonNegativeInt32(value)
  return number > 0 && !value.startsWith('0') ? number : NaN
}

module.exports = { readUnsignedInteger, readNonNegativeInt32, readPositiveId }
