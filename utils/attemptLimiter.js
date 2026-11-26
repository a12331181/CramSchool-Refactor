const { createHmac, randomBytes } = require('node:crypto')
const net = require('node:net')

// 單 App process 的有限容量嘗試窗口。同步取得配額，避免同時多筆請求越過限制。
function createAttemptLimiter({ limit, windowMs, maxKeys = 10000, now = Date.now, secret = randomBytes(32) }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1 ||
      !Number.isSafeInteger(maxKeys) || maxKeys < 1) throw Error('Invalid attempt limit')
  const entries = new Map()
  let nextSweep = 0
  function take(key) {
    const stamp = now()
    if (stamp >= nextSweep) {
      for (const [id, entry] of entries) if (entry.until <= stamp) entries.delete(id)
      nextSweep = stamp + Math.min(60000, windowMs)
    }
    // 不保存明文帳號/IP；使用每次 process 啟動隨機的 HMAC key。
    const id = createHmac('sha256', secret).update(String(key)).digest('hex')
    let entry = entries.get(id)
    if (entry && entry.until <= stamp) { entries.delete(id); entry = undefined }
    if (!entry) {
      // 不淘汰仍有效的限制以騰出位置；容量耗盡時拒絕新的 key，避免攻擊繞過。
      if (entries.size >= maxKeys) return { allowed: false, retryAfter: Math.max(1, Math.ceil((nextSweep - stamp) / 1000)), capacity: true }
      entry = { count: 0, until: stamp + windowMs }
      entries.set(id, entry)
    }
    if (entry.count >= limit) return { allowed: false, retryAfter: Math.max(1, Math.ceil((entry.until - stamp) / 1000)) }
    entry.count++
    return { allowed: true }
  }
  return { take }
}

function normalizeIp(value) {
  if (typeof value !== 'string' || value.length > 64) return 'unknown'
  const ip = value.toLowerCase().split('%')[0]
  if (ip.startsWith('::ffff:') && net.isIP(ip.slice(7)) === 4) return ip.slice(7)
  if (net.isIP(ip) === 4) return ip
  if (net.isIP(ip) !== 6) return 'unknown'
  // WHATWG URL 正規化 IPv6 表示，避免同一來源用不同縮寫分散計數。
  const canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1)
  if (/^::ffff:[0-9a-f]+:[0-9a-f]+$/.test(canonical)) {
    const parts = canonical.slice(7).split(':').map(part => parseInt(part, 16))
    return [parts[0] >> 8, parts[0] & 255, parts[1] >> 8, parts[1] & 255].join('.')
  }
  return canonical
}

function normalizeLoginEmail(value) {
  if (typeof value !== 'string' || value.length > 254 || /[\u0000-\u001f\u007f]/.test(value)) return null
  const email = value.trim().toLowerCase()
  return email.length && email.includes('@') ? email : null
}

function accountAttemptKey(user, email) {
  // 已存在的帳號依 DB 真正匹配的 id 計數，不受 collation、大小寫等別名影響。
  return user ? `user:${user.id}` : `unknown:${email ? email.normalize('NFKD').replace(/\p{M}/gu, '') : 'invalid'}`
}

module.exports = { createAttemptLimiter, normalizeIp, normalizeLoginEmail, accountAttemptKey }
