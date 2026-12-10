const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { parseEnv } = require('node:util')

const root = path.resolve(__dirname, '..')
const read = name => parseEnv(fs.readFileSync(path.join(root, name), 'utf8'))
const development = read('.env.example')
const isolated = read('.env.test.example')
const supported = new Set([
  'NODE_ENV', 'CRAMSCHOOL_ENV', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER',
  'DB_PASSWORD', 'DB_TIMEZONE', 'SESSION_SECRET', 'TRUST_PROXY_HOPS', 'UPLOAD_DIR',
  'GOOGLE_CALENDAR_SYNC', 'GOOGLE_CALENDAR_ID', 'GOOGLE_CALENDAR_NAMESPACE',
  'CRAMSCHOOL_MYSQL_LOGIN_PATH'
])

test('development template preserves its existing environment and identity', () => {
  assert.equal(development.NODE_ENV, 'development')
  assert.equal(development.CRAMSCHOOL_ENV, 'development')
  assert.equal(development.DB_NAME, 'cramschool_dev')
  assert.equal(development.DB_USER, 'cramschool_dev')
  assert.equal(development.UPLOAD_DIR, undefined)
})

test('test template matches the canonical isolated database contract', () => {
  assert.equal(isolated.NODE_ENV, 'test')
  assert.equal(isolated.CRAMSCHOOL_ENV, 'test')
  assert.equal(isolated.DB_HOST, '127.0.0.1')
  assert.equal(isolated.DB_PORT, '3306')
  assert.equal(isolated.DB_NAME, 'cram_school_test')
  assert.equal(isolated.DB_USER, 'cram_school_test')
  assert.notEqual(isolated.DB_NAME, development.DB_NAME)
  assert.notEqual(isolated.DB_USER, development.DB_USER)
  assert.equal(isolated.DB_TIMEZONE, '+00:00')
  assert.equal(isolated.TRUST_PROXY_HOPS, '0')
})

test('both tracked templates omit secrets and external calendar access', () => {
  for (const env of [development, isolated]) {
    assert.equal(env.DB_PASSWORD, '')
    assert.equal(env.SESSION_SECRET, '')
    assert.equal(env.GOOGLE_CALENDAR_SYNC, '0')
    assert.equal(env.GOOGLE_CALENDAR_ID, undefined)
    assert.equal(env.GOOGLE_CALENDAR_NAMESPACE, undefined)
  }
  assert.equal(isolated.UPLOAD_DIR, '')
})

test('templates use only supported settings and never grant seed permission', () => {
  for (const env of [development, isolated]) {
    for (const key of Object.keys(env)) assert.ok(supported.has(key), `Unexpected key: ${key}`)
    assert.equal(env.CRAMSCHOOL_ALLOW_DISPOSABLE_SEED, undefined)
    assert.equal(env.CRAMSCHOOL_SEED_DB, undefined)
  }
})
