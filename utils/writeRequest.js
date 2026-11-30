const { createHash } = require('node:crypto')

// 保留既有合併收款 UUID v4 格式與 SHA-256 序列化，避免舊 requestKey 無法重放。
function isRequestKey(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
    && value.length === 36
}

// 呼叫端須先正規化資料（欄位順序、集合排序、空字串等）。不接受任意未驗證物件。
function digestOrderedRequest(parts) {
  if (!Array.isArray(parts)) throw new TypeError('Ordered request parts are required.')
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

function isWritableVersion(value, max) {
  return Number.isSafeInteger(value) && Number.isSafeInteger(max) && value >= 0 && value < max
}

module.exports = { isRequestKey, digestOrderedRequest, isWritableVersion }
