// 此清單只允許確實接有 Multer 及解析後 verifyForm 的上傳路由。
const MULTIPART_ROUTES = Object.freeze([
  ['POST', /^\/admin\/students$/],
  ['PUT', /^\/admin\/students\/[1-9]\d{0,9}$/],
  ['PUT', /^\/users\/[1-9]\d{0,9}$/],
  ['POST', /^\/cramschool\/meetings$/],
  ['POST', /^\/cramschool\/meetings\/[1-9]\d{0,9}\/edit$/],
  ['POST', /^\/cramschool\/courses\/[1-9]\d{0,9}\/diaries$/],
  ['POST', /^\/cramschool\/courses\/[1-9]\d{0,9}\/diaries\/[1-9]\d{0,9}\/edit$/]
])

function allowsMultipart(method, path) {
  return typeof path === 'string' && MULTIPART_ROUTES.some(([verb, pattern]) => verb === method && pattern.test(path))
}

function sameOrigin(origin, protocol, host) {
  if (typeof origin !== 'string' || !['http', 'https'].includes(protocol) || typeof host !== 'string') return false
  try {
    const source = new URL(origin)
    const expected = new URL(`${protocol}://${host}`)
    return source.origin === origin && source.origin === expected.origin && !expected.username && !expected.password && expected.pathname === '/'
  } catch { return false }
}

function methodOverrideAllowed(method, value) {
  return value === undefined || (method === 'POST' && ['PUT', 'DELETE'].includes(value))
}

const CSP = ["default-src 'self'", "script-src 'self'", "script-src-attr 'none'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
  "font-src 'self'", "connect-src 'self'", "object-src 'none'", "frame-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'"].join('; ')

module.exports = { allowsMultipart, sameOrigin, methodOverrideAllowed, CSP }
