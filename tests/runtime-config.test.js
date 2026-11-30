const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const { getEnvironment, getDatabaseConfig, getStorageConfig, getAppConfig, getCalendarConfig } = require('../config/runtime')

const dev = { NODE_ENV: 'development', CRAMSCHOOL_ENV: 'development', DB_HOST: 'localhost', DB_NAME: 'school_dev', DB_USER: 'dev', DB_PASSWORD: 'test-only' }
const prod = { ...dev, NODE_ENV: 'production', CRAMSCHOOL_ENV: 'production', DB_NAME: 'school_prod', UPLOAD_DIR: path.resolve(os.tmpdir(), 'cramschool-runtime-test', 'prod', 'upload'), SESSION_SECRET: 'x'.repeat(32) }

test('reject missing or mismatched environment and invalid names', () => {
  assert.throws(() => getEnvironment({}), /CRAMSCHOOL_ENV/)
  assert.throws(() => getEnvironment({ ...dev, NODE_ENV: 'test' }), /CRAMSCHOOL_ENV/)
  assert.throws(() => getEnvironment({ NODE_ENV: 'staging' }), /NODE_ENV/)
})
test('database configuration is explicit and validates port, name, timezone and required fields', () => {
  assert.equal(getDatabaseConfig(dev).port, 3306)
  assert.equal(getDatabaseConfig(prod).database, 'school_prod')
  for (const override of [{ DB_PASSWORD: '' }, { DB_NAME: 'a/b' }, { DB_PORT: '3306x' }, { DB_PORT: '65536' }, { DB_TIMEZONE: '+24:00' }, { DB_HOST: '' }]) {
    assert.throws(() => getDatabaseConfig({ ...dev, ...override }))
  }
})
test('development preserves old upload and temp paths; other environments require explicit paths', () => {
  const storage = getStorageConfig(dev)
  assert.equal(storage.uploadDir, path.resolve(__dirname, '../upload'))
  assert.equal(storage.tempDir, path.resolve(__dirname, '../temp'))
  assert.throws(() => getStorageConfig({ ...prod, UPLOAD_DIR: undefined }))
  assert.throws(() => getStorageConfig({ ...prod, UPLOAD_DIR: storage.uploadDir }))
  assert.throws(() => getStorageConfig({ ...prod, UPLOAD_DIR: 'relative' }))
  assert.equal(getStorageConfig(prod).tempDir, `${prod.UPLOAD_DIR}-temp`)
})
test('production requires a strong-length secret and explicit proxy setting', () => {
  assert.equal(getAppConfig(prod).secureCookie, true)
  assert.throws(() => getAppConfig({ ...prod, SESSION_SECRET: 'short' }))
  assert.throws(() => getAppConfig({ ...prod, TRUST_PROXY_HOPS: '2' }))
  assert.equal(getAppConfig(dev).secureCookie, false)
})
test('calendar is disabled by default and requires explicit destination when enabled', () => {
  assert.deepEqual(getCalendarConfig(dev), { enabled: false })
  assert.throws(() => getCalendarConfig({ ...dev, GOOGLE_CALENDAR_SYNC: '1' }))
  assert.equal(getCalendarConfig({ ...dev, GOOGLE_CALENDAR_SYNC: '1', GOOGLE_CALENDAR_ID: 'test-calendar', GOOGLE_CALENDAR_NAMESPACE: 'dev' }).enabled, true)
})
