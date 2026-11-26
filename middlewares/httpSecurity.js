const { CSP, methodOverrideAllowed } = require('../utils/requestSecurity')

function securityHeaders({ production }) {
  return (req, res, next) => {
    res.set({
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
    })
    if (production && req.secure) res.set('Strict-Transport-Security', 'max-age=31536000')
    return next()
  }
}

function noStore(req, res, next) {
  res.set('Cache-Control', 'private, no-store')
  return next()
}

function validateMethodOverride(req, res, next) {
  if (!methodOverrideAllowed(req.method, req.query?._method)) {
    const error = Error('Unsupported method override')
    error.status = 400
    return next(error)
  }
  return next()
}

module.exports = { securityHeaders, noStore, validateMethodOverride }
