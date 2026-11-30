// 教師編號保留既有年度、補習班代碼及流水號，不重編歷史。
const isTeacherNumber = value => typeof value === 'string' && /^T[0-9]{10}$/.test(value) && value.length === 11
const isLegacyTeacherNumber = value => typeof value === 'string' && /^[0-9]{10}$/.test(value) && value.length === 10
function teacherNumberPrefix(year, schoolCode) {
  if (!Number.isInteger(year) || year < 1000 || year > 9999 || typeof schoolCode !== 'string' || !/^[0-9]{3}$/.test(schoolCode)) throw Error('Invalid teacher number scope.')
  return `T${year}${schoolCode}`
}
function nextTeacherNumber(year, schoolCode, counter, largest) {
  const prefix = teacherNumberPrefix(year, schoolCode)
  if (!Number.isInteger(counter) || counter < 0 || counter > 999 || (largest != null && (!isTeacherNumber(largest) || !largest.startsWith(prefix)))) throw Error('Invalid teacher number high-water mark.')
  const next = Math.max(counter, largest == null ? 0 : Number(largest.slice(-3))) + 1
  if (next > 999) throw Error('這個年度與補習班的帳號流水號已用完')
  return { userNo: prefix + String(next).padStart(3, '0'), nextNumber: next }
}
module.exports = { isTeacherNumber, isLegacyTeacherNumber, teacherNumberPrefix, nextTeacherNumber }
