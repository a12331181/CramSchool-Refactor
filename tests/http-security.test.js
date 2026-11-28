const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { allowsMultipart, sameOrigin, methodOverrideAllowed, CSP } = require('../utils/requestSecurity')
const { securityHeaders, noStore, validateMethodOverride } = require('../middlewares/httpSecurity')

test('only existing upload verbs and paths may defer CSRF to multipart parser', () => {
  for (const [verb, route] of [['POST', '/admin/students'], ['PUT', '/admin/students/1'], ['PUT', '/users/2'], ['POST', '/cramschool/meetings'], ['POST', '/cramschool/courses/3/diaries']]) assert.equal(allowsMultipart(verb, route), true)
  for (const [verb, route] of [['POST', '/logout'], ['PUT', '/admin/users/1/activation'], ['POST', '/admin/users/invitations'], ['POST', '/cramschool/makeups/1'], ['DELETE', '/admin/students/1'], ['PUT', '/users/0'], ['PUT', '/users/1/extra'], ['POST', '/cramschool/meetings/1']]) assert.equal(allowsMultipart(verb, route), false)
})
test('Origin must exactly match scheme and host; opaque/malformed origins rejected', () => {
  assert.equal(sameOrigin('https://school.example', 'https', 'school.example'), true)
  assert.equal(sameOrigin('http://localhost:3000', 'http', 'localhost:3000'), true)
  for (const value of [undefined, 'null', 'http://school.example', 'https://evil.example', 'https://school.example.evil.example', 'https://school.example/path', 'https://user@school.example', 'https://school.example, https://evil.example']) assert.equal(sameOrigin(value, 'https', 'school.example'), false)
})
test('method override accepts POST to PUT/DELETE only, invalid override returns 400', () => {
  for (const verb of ['PUT', 'DELETE']) assert.equal(methodOverrideAllowed('POST', verb), true)
  assert.equal(methodOverrideAllowed('GET', undefined), true)
  for (const [method, value] of [['GET', 'DELETE'], ['POST', 'GET'], ['POST', 'TRACE'], ['POST', ['PUT','DELETE']], ['POST', '']]) assert.equal(methodOverrideAllowed(method, value), false)
  validateMethodOverride({ method: 'GET', query: { _method: 'DELETE' } }, {}, error => assert.equal(error.status, 400))
})
test('HTTP header defaults deny inline script and cache dynamic responses; HSTS only secure prod', () => {
  function run(production, secure) { const headers = {}; const res = { set(key, value) { typeof key === 'string' ? headers[key] = value : Object.assign(headers, key) } }; securityHeaders({ production })({ secure }, res, () => {}); noStore({}, res, () => {}); return headers }
  const production = run(true, true)
  assert.equal(production['Content-Security-Policy'], CSP); assert.match(CSP, /script-src 'self'/); assert.match(CSP, /script-src-attr 'none'/)
  assert.equal(production['Cache-Control'], 'private, no-store'); assert.equal(production['X-Frame-Options'], 'DENY'); assert.ok(production['Strict-Transport-Security'])
  assert.equal(run(false, true)['Strict-Transport-Security'], undefined); assert.equal(run(true, false)['Strict-Transport-Security'], undefined)
})
test('Handlebars templates no longer contain inline scripts or inline event handlers', () => {
  const views = path.resolve(__dirname, '../views')
  for (const relative of fs.readdirSync(views, { recursive: true })) {
    if (!relative.endsWith('.handlebars')) continue
    const text = fs.readFileSync(path.join(views, relative), 'utf8')
    assert.doesNotMatch(text, /<script\s*>|\son[a-z]+\s*=\s*["']/i, relative)
  }
})

// 不需要實際 DB；以 mock HTTP request/response 直接驗證 middleware 控制流程。
process.env.NODE_ENV = 'development'
process.env.CRAMSCHOOL_ENV = 'development'
delete process.env.UPLOAD_DIR
const { protectForms, verifyForm } = require('../middlewares/formSecurity')
const validToken = 'a'.repeat(64)
function formFixture({ method = 'POST', route = '/logout', multipart = false, origin, token = validToken, body = {}, file } = {}) {
  const req = { method, path: route, protocol: 'https', session: token ? { formSecurityToken: token } : {}, body, file,
    get(name) { return ({ Origin: origin, host: 'school.example', Accept: 'text/plain' })[name] }, is(type) { return multipart && type === 'multipart/form-data' } }
  const result = { next: 0, status: null }
  const res = { req, locals: {}, vary() {}, status(value) { result.status = value; return this }, send() { return this } }
  return { req, res, result, next() { result.next++ } }
}
test('protectForms denies multipart on non-upload routes even with same Origin', () => {
  const f = formFixture({ multipart: true, origin: 'https://school.example' })
  protectForms(f.req, f.res, f.next)
  assert.equal(f.result.status, 403); assert.equal(f.result.next, 0)
})
test('allowed multipart requires same-origin and parsed token; ordinary writes require token too', () => {
  const f = formFixture({ route: '/admin/students', multipart: true, origin: 'https://school.example' })
  protectForms(f.req, f.res, f.next); assert.equal(f.result.next, 1)
  verifyForm(f.req, f.res, f.next); assert.equal(f.result.status, 403); assert.equal(f.result.next, 1)
  f.req.body._csrf = validToken
  verifyForm(f.req, f.res, f.next); assert.equal(f.result.next, 2)
  for (const params of [{ route: '/admin/students', multipart: true }, { route: '/admin/students', multipart: true, origin: 'https://evil.example' }, { body: { _csrf: validToken }, origin: 'https://evil.example' }, { body: { _csrf: validToken }, token: null }, {}]) {
    const bad = formFixture(params); protectForms(bad.req, bad.res, bad.next)
    assert.equal(bad.result.status, 403); assert.equal(bad.result.next, 0)
  }
  const good = formFixture({ body: { _csrf: validToken } }); protectForms(good.req, good.res, good.next); assert.equal(good.result.next, 1)
})
test('rejected parsed file is removed before sending CSRF error', async () => {
  const os = require('node:os')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'school-csrf-test-'))
  const file = path.join(tmp, 'upload')
  fs.writeFileSync(file, 'temporary test fixture')
  try {
    const f = formFixture({ file: { path: file } })
    await verifyForm(f.req, f.res, f.next)
    assert.equal(f.result.status, 403); assert.equal(f.result.next, 0); assert.equal(fs.existsSync(file), false)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
})
// 確保同源表單提交不會因 Referrer-Policy 設定而失敗。
test('Referrer-Policy preserves same-origin form submissions', () => {
  for (const production of [false, true]) {
    const headers = {}
    const res = {
      set(key, value) {
        if (typeof key === 'string') {
          headers[key] = value
        } else {
          Object.assign(headers, key)
        }
      }
    }

    securityHeaders({ production })(
      { secure: production },
      res,
      () => {}
    )

    assert.equal(headers['Referrer-Policy'], 'same-origin')
  }
})

// 確保合法登入請求可以通過 CSRF，
// 但仍拒絕不明來源及跨來源請求。
test('signin accepts valid same-origin forms and rejects unsafe origins', () => {
  const good = formFixture({
    route: '/signin',
    origin: 'https://school.example',
    body: { _csrf: validToken }
  })

  protectForms(good.req, good.res, good.next)

  assert.equal(good.result.next, 1)
  assert.equal(good.result.status, null)

  for (const origin of ['null', 'https://evil.example']) {
    const bad = formFixture({
      route: '/signin',
      origin,
      body: { _csrf: validToken }
    })

    protectForms(bad.req, bad.res, bad.next)

    assert.equal(bad.result.status, 403)
    assert.equal(bad.result.next, 0)
  }
})