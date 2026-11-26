const { AsyncLocalStorage } = require('node:async_hooks')
const { randomUUID } = require('node:crypto')

const context = new AsyncLocalStorage()

function requestContext(req, res, next) {
  // 不信任外部傳入的追蹤識別，避免偽造或注入日誌。
  const requestId = randomUUID()
  req.requestId = requestId
  res.setHeader('X-Request-Id', requestId)
  return context.run({ requestId }, next)
}

function getRequestId() {
  return context.getStore()?.requestId ?? null
}

function populateAuditRequestId(record) {
  const requestId = getRequestId()
  if (requestId) record.requestId = requestId
}

module.exports = { requestContext, getRequestId, populateAuditRequestId }
