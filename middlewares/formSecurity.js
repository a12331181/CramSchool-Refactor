const { createSessionFormToken, isValidSessionFormToken } = require('../utils/sessionFormToken')
const { sendPageError } = require('../utils/pageError')
const { discardTempFile } = require('../utils/imageStorage')
const { allowsMultipart, sameOrigin } = require('../utils/requestSecurity')

function verifyForm(req, res, next) {
  const submitted = req.body?._csrf ?? req.get('X-CSRF-Token')
  if (isValidSessionFormToken(submitted, req.session?.formSecurityToken)) return next()
  if (req.file?.path) return discardTempFile(req.file.path).then(() => deny(res), next)
  return deny(res)
}

function deny(res) {
  return sendPageError(res, 403, '表單已過期或來源不正確，請重新開啟頁面後再送出。')
}

function protectForms(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    req.session.formSecurityToken ||= createSessionFormToken()
    res.locals.csrfToken = req.session.formSecurityToken
    return next()
  }
  // 不因無效的寫入請求建立新 CSRF token；既有 token 才可進入上傳解析。
  if (!req.session?.formSecurityToken) return deny(res)
  res.locals.csrfToken = req.session.formSecurityToken
  const origin = req.get('Origin')
  if (origin !== undefined && !sameOrigin(origin, req.protocol, req.get('host'))) return deny(res)
  if (req.is('multipart/form-data')) {
    // 僅允許已核對的上傳 route，且必須有同源 Origin。
    // 仍必須由該 route 在 Multer 解析後驗證表單 token。
    if (!allowsMultipart(req.method, req.path) || !sameOrigin(origin, req.protocol, req.get('host'))) return deny(res)
    return next()
  }
  return verifyForm(req, res, next)
}

module.exports = { protectForms, verifyForm }
