const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { parseEnv } = require('node:util')
const { DB, assertTestEnvironment, cleanChildEnvironment, grantSchema, assertGrantScope, newSettings, writeNewSettings, assertVacant, overlaps } = require('../scripts/test-environment-policy')
const recipient = ' TO `cram_school_test`@`localhost`'
const usage = 'GRANT USAGE ON *.*' + recipient
const scoped = mode => 'GRANT ALL PRIVILEGES ON `' + grantSchema(mode) + '`.*' + recipient

test('generated settings are canonical, random and contain no seed or admin authority', () => {
  const dir = path.join(os.tmpdir(), 'isolated upload')
  const a = parseEnv(newSettings(dir).contents), b = parseEnv(newSettings(dir).contents)
  assertTestEnvironment(a)
  assert.notEqual(a.DB_PASSWORD, b.DB_PASSWORD)
  assert.notEqual(a.DB_PASSWORD, a.SESSION_SECRET)
  assert.equal(a.CRAMSCHOOL_ALLOW_DISPOSABLE_SEED, undefined)
  assert.equal(a.CRAMSCHOOL_TEST_ADMIN_PASSWORD, undefined)
  for (const [key, value] of Object.entries({ NODE_ENV: 'production', DB_NAME: 'other', DB_USER: 'root', DB_HOST: 'remote', DB_TIMEZONE: '+08:00', GOOGLE_CALENDAR_SYNC: '1', TRUST_PROXY_HOPS: '1', UPLOAD_DIR: 'relative' })) {
    assert.throws(() => assertTestEnvironment({ ...a, [key]: value }))
  }
})
test('private settings use exclusive creation and never overwrite', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-test-'))
  const file = path.join(dir, '.env.test')
  try { writeNewSettings(file, 'original'); assert.throws(() => writeNewSettings(file, 'replacement'), { code: 'EEXIST' }); assert.equal(fs.readFileSync(file, 'utf8'), 'original') }
  finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
test('pre-existing database or any matching account blocks fresh initialization', () => {
  assert.doesNotThrow(() => assertVacant(0, 0))
  for (const [a, b] of [[1, 0], [0, 1], [1, 2]]) assert.throws(() => assertVacant(a, b), /EXISTING_DB_OR_ACCOUNT/)
})
test('grant scope handles literal underscore and partial revokes', () => {
  assert.equal(grantSchema(false), 'cram\\_school\\_test')
  assert.equal(grantSchema(true), DB)
  for (const mode of [true, false]) assert.doesNotThrow(() => assertGrantScope([usage, scoped(mode)], mode, 'NONE'))
  for (const grant of [scoped(true), 'GRANT SELECT ON *.*' + recipient, 'GRANT ALL PRIVILEGES ON `other`.*' + recipient, scoped(false) + ' WITH GRANT OPTION', 'GRANT `role`@`%`' + recipient]) {
    assert.throws(() => assertGrantScope([usage, grant], false, 'NONE'), /UNSAFE_GRANT_SCOPE/)
  }
  assert.throws(() => assertGrantScope([usage], false, 'NONE'), /MISSING_TEST_SCHEMA_GRANT/)
  assert.throws(() => assertGrantScope([usage, scoped(false)], false, 'role'), /ACTIVE_MYSQL_ROLE/)
})
test('admin and seed authorization never leak into ordinary child environments', () => {
  const source = { Path: 'x', NODE_ENV: 'test', cramschool_test_admin_password: 'secret', CRAMSCHOOL_TEST_ADMIN_USER: 'root', cramschool_seed_db: 'other', CRAMSCHOOL_ALLOW_DISPOSABLE_SEED: '1' }
  assert.deepEqual(cleanChildEnvironment(source), { Path: 'x', NODE_ENV: 'test' })
  assert.deepEqual(cleanChildEnvironment(source, true), { Path: 'x', NODE_ENV: 'test', CRAMSCHOOL_ALLOW_DISPOSABLE_SEED: '1', CRAMSCHOOL_SEED_DB: DB })
})
test('storage comparisons reject identical and nested paths', () => {
  const a = path.join(os.tmpdir(), 'a')
  assert.equal(overlaps(a, a), true)
  assert.equal(overlaps(a, path.join(a, 'child')), true)
  assert.equal(overlaps(path.join(a, 'child'), a), true)
  assert.equal(overlaps(a, a + '-other'), false)
})

test('partial revokes must have a recognized server value', () => {
  const { readPartialRevokes } = require('../scripts/test-environment-policy')
  for (const value of [1, '1', 'ON', true]) assert.equal(readPartialRevokes(value), true)
  for (const value of [0, '0', 'OFF', false]) assert.equal(readPartialRevokes(value), false)
  assert.throws(() => readPartialRevokes(undefined), /UNKNOWN_PARTIAL_REVOKES_MODE/)
})

test('fresh CLI requires confirmation and inspect never creates a settings file', () => {
  const { spawnSync } = require('node:child_process')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-cli-'))
  try {
    fs.mkdirSync(path.join(dir, 'scripts'))
    for (const name of ['test-environment.js', 'test-environment-policy.js']) fs.copyFileSync(path.join(__dirname, '..', 'scripts', name), path.join(dir, 'scripts', name))
    const cli = path.join(dir, 'scripts', 'test-environment.js')
    for (const [action, reason] of [['init', 'FRESH_INIT_REQUIRES_CONFIRM'], ['inspect', 'TEST_SETTINGS_REQUIRED'], ['verify', 'TEST_SETTINGS_REQUIRED']]) {
      const result = spawnSync(process.execPath, [cli, action], { encoding: 'utf8', timeout: 5000 })
      assert.equal(result.status, 1)
      assert.match(result.stderr, new RegExp(reason))
      assert.equal(fs.existsSync(path.join(dir, '.env.test')), false)
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
