const { createAttemptLimiter, normalizeIp, accountAttemptKey } = require('../utils/attemptLimiter')
const { getRequestId } = require('../utils/requestContext')

const WINDOW_MS = 15 * 60 * 1000
const loginIp = createAttemptLimiter({ limit: 60, windowMs: WINDOW_MS })
const loginAccount = createAttemptLimiter({ limit: 5, windowMs: WINDOW_MS })
const tokenIp = createAttemptLimiter({ limit: 20, windowMs: WINDOW_MS })

function securityEvent(event, scope) {
  // 不寫入帳號、IP、URL、密碼、token 或 request body。
  process.stderr.write(JSON.stringify({ event, scope, requestId: getRequestId() }) + '\n')
}

function rejectAttempt(req, result, scope) {
  securityEvent('auth_rate_limited', scope)
  req.res.setHeader('Retry-After', String(result.retryAfter))
  const error = Error('Authentication attempt limit')
  error.status = 429
  return error
}

function limitIp(limiter, scope) {
  return (req, res, next) => {
    const result = limiter.take(normalizeIp(req.ip))
    return result.allowed ? next() : next(rejectAttempt(req, result, scope))
  }
}

function checkLoginAccount(req, user, email) {
  const result = loginAccount.take(accountAttemptKey(user, email))
  return result.allowed ? null : rejectAttempt(req, result, 'account')
}

module.exports = {
  limitLoginIp: limitIp(loginIp, 'login_ip'),
  limitTokenIp: limitIp(tokenIp, 'token_ip'),
  checkLoginAccount,
  securityEvent
}
