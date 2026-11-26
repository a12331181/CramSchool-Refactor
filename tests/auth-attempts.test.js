const test = require('node:test')
const assert = require('node:assert/strict')
const { createAttemptLimiter, normalizeIp, normalizeLoginEmail, accountAttemptKey } = require('../utils/attemptLimiter')

test('attempts are reserved immediately and blocked until exact window end', () => {
  let now = 1000
  const limiter = createAttemptLimiter({ limit: 5, windowMs: 900000, now: () => now })
  for (let i = 0; i < 5; i++) assert.equal(limiter.take('account:1').allowed, true)
  assert.deepEqual(limiter.take('account:1'), { allowed: false, retryAfter: 900 })
  assert.equal(limiter.take('account:2').allowed, true)
  now += 899999
  assert.deepEqual(limiter.take('account:1'), { allowed: false, retryAfter: 1 })
  now++
  assert.equal(limiter.take('account:1').allowed, true)
})
test('capacity fails closed without evicting active keys; expiry permits new keys', () => {
  let now = 1000
  const limiter = createAttemptLimiter({ limit: 1, windowMs: 60000, maxKeys: 2, now: () => now })
  assert.equal(limiter.take('a').allowed, true); assert.equal(limiter.take('b').allowed, true)
  assert.deepEqual(limiter.take('c'), { allowed: false, retryAfter: 60, capacity: true })
  assert.equal(limiter.take('a').allowed, false)
  now += 60000
  assert.equal(limiter.take('c').allowed, true)
})
test('IPv4-mapped IPv6 and equivalent IPv6 forms use same source key', () => {
  assert.equal(normalizeIp('::ffff:192.0.2.1'), '192.0.2.1')
  assert.equal(normalizeIp('::ffff:c000:201'), '192.0.2.1')
  assert.equal(normalizeIp('2001:0db8:0:0:0:0:0:1'), normalizeIp('2001:db8::1'))
  assert.equal(normalizeIp(undefined), 'unknown')
  assert.equal(normalizeIp('192.0.2.1, 203.0.113.9'), 'unknown')
})
test('login key uses real account id rather than supplied alias; invalid values bounded', () => {
  assert.equal(normalizeLoginEmail(' Test@Example.com '), 'test@example.com')
  assert.equal(normalizeLoginEmail(['test@example.com']), null)
  assert.equal(normalizeLoginEmail('x'.repeat(255)), null)
  assert.equal(normalizeLoginEmail('user@example.com\n'), null)
  assert.equal(accountAttemptKey({ id: 42 }, 'test@example.com'), accountAttemptKey({ id: 42 }, 'TEST@example.com'))
  assert.equal(accountAttemptKey(null, 'tést@example.com'), accountAttemptKey(null, 'test@example.com'))
})
