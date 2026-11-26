const test = require('node:test')
const assert = require('node:assert/strict')
const { requestContext, getRequestId, populateAuditRequestId } = require('../utils/requestContext')
const { applicationError, getErrorStatus } = require('../middlewares/applicationError')

function runRequest(callback) {
  const req = { get: () => '', requestId: 'external' }
  const res = { setHeader(name, value) { this[name] = value } }
  return requestContext(req, res, () => callback(req, res))
}

test('concurrent request contexts isolate generated IDs and populate audit rows', async () => {
  const ids = await Promise.all(Array.from({ length: 8 }, () => runRequest(async (req, res) => {
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(getRequestId(), req.requestId)
    assert.equal(res['X-Request-Id'], req.requestId)
    assert.notEqual(req.requestId, 'external')
    const row = {}
    populateAuditRequestId(row)
    assert.equal(row.requestId, req.requestId)
    return req.requestId
  })))
  assert.equal(new Set(ids).size, 8)
  assert.equal(getRequestId(), null)
  const row = { requestId: 'job-reference' }
  populateAuditRequestId(row)
  assert.equal(row.requestId, 'job-reference')
})

test('only known client status codes are exposed', () => {
  assert.equal(getErrorStatus({ status: 413 }), 413)
  for (const status of [200, 302, 499, 503, '400', NaN]) assert.equal(getErrorStatus({ status }), 500)
})

test('error response and structured event omit secret details', () => runRequest((req, res) => {
  let response
  Object.assign(res, { vary() {}, status(s) { this.code = s; return this }, type() { return this }, send(s) { response = s } })
  applicationError(new Error('SECRET SQL password'), req, res, () => assert.fail('unexpected next'))
  assert.equal(res.code, 500)
  assert.equal(res['Cache-Control'], 'private, no-store')
  assert.ok(response.includes(req.requestId))
  assert.doesNotMatch(response, /SECRET|SQL|password/)
}))

test('HTML render failure falls back to a safe response', () => runRequest((req, res) => {
  req.get = () => 'text/html'
  req.accepts = () => 'html'
  Object.assign(res, { vary() {}, status(s) { this.code = s; return this }, type() { return this }, send(s) { this.body = s }, render(view, data, cb) { assert.equal(data.requestId, req.requestId); cb(new Error('secret render')) } })
  applicationError(new Error('secret'), req, res, () => assert.fail('unexpected next'))
  assert.equal(res.code, 500)
  assert.doesNotMatch(res.body, /secret/)
  assert.ok(res.body.includes(req.requestId))
}))
