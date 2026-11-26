const { wantsHtmlPage } = require('../utils/pageError')
const { getRequestId } = require('../utils/requestContext')

const clientMessages = Object.freeze({
  400: '請求格式不正確。', 401: '請先登入。', 403: '沒有操作權限。',
  404: '找不到這個頁面。', 405: '不支援此操作。', 409: '資料已變更，請重新確認。',
  413: '請求資料過大。', 415: '不支援此資料格式。', 422: '請確認輸入資料。', 429: '操作過於頻繁。'
})

function getErrorStatus(error) {
  const status = error?.statusCode ?? error?.status
  return Number.isInteger(status) && Object.hasOwn(clientMessages, status) ? status : 500
}

function writeErrorEvent(req, status) {
  // 不輸出原始例外、SQL、URL、body、headers 或個資。
  process.stderr.write(JSON.stringify({ event: 'http_error', status, requestId: getRequestId() }) + '\n')
}

function applicationError(error, req, res, next) {
  const status = getErrorStatus(error)
  writeErrorEvent(req, status)
  if (res.headersSent) {
    // 不把可能含有機密的原始例外交給 Express 預設 handler。
    return next(new Error('Response interrupted'))
  }
  const requestId = getRequestId()
  const message = clientMessages[status] ?? '系統暫時無法處理請求。'
  res.setHeader('Cache-Control', 'private, no-store')
  res.vary('Accept')
  res.status(status)
  if (wantsHtmlPage(req)) {
    const signedIn = Boolean(req.user)
    return res.render('errors/status', {
      layout: signedIn ? 'workspace' : 'access', workspaceTitle: '操作提示',
      status, message, signedIn, requestId
    }, (renderError, html) => {
      if (res.headersSent) return
      if (renderError) return res.type('text/plain').send(`${message}${requestId ? `\nRequest ID: ${requestId}` : ''}`)
      return res.type('html').send(html)
    })
  }
  // 維持既有非 HTML 操作以純文字回應的相容性。
  return res.type('text/plain').send(`${message}${requestId ? `\nRequest ID: ${requestId}` : ''}`)
}

module.exports = { applicationError, getErrorStatus }
