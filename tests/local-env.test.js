const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { loadLocalEnvironment } = require('../scripts/local-env')
const { getDatabaseConfig } = require('../config/runtime')

const dev = `NODE_ENV=development\nCRAMSCHOOL_ENV=development\nDB_HOST=localhost\nDB_NAME=school_dev\nDB_USER=dev\nDB_PASSWORD='test # password'\n`
function fixture(t, name = 'development', content = dev) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cram-local-env-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  if (content !== null) fs.writeFileSync(path.join(dir, `.env.${name}`), content)
  return dir
}
test('local file is authoritative, including quoted password and Windows casing', t => {
  const env = loadLocalEnvironment('development', fixture(t), { NODE_ENV: 'production', DB_NAME: 'prod', db_password: 'old', UPLOAD_DIR: '/old', GOOGLE_CALENDAR_SYNC: '1', PATH: 'example' })
  assert.equal(getDatabaseConfig(env).database, 'school_dev')
  assert.equal(env.DB_PASSWORD, 'test # password')
  assert.equal(env.db_password, undefined)
  assert.equal(env.UPLOAD_DIR, undefined)
  assert.equal(env.GOOGLE_CALENDAR_SYNC, undefined)
  assert.equal(env.PATH, 'example')
})
test('missing file never falls back to shell credentials', t => {
  assert.throws(() => loadLocalEnvironment('development', fixture(t, 'development', null), { DB_NAME: 'prod' }), /Cannot read/)
})
test('missing DB password never falls back to shell credentials', t => {
  assert.throws(() => loadLocalEnvironment('development', fixture(t, 'development', dev.replace(/DB_PASSWORD.*/, '')), { DB_PASSWORD: 'old' }), /DB_PASSWORD is required/)
})
test('wrong markers and production file are rejected', t => {
  assert.throws(() => loadLocalEnvironment('test', fixture(t, 'test'), {}), /both environment markers/i)
  assert.throws(() => loadLocalEnvironment('production', '/unused', {}), /Only development and test/)
})
test('file cannot inject arbitrary Node options or seed authorization', t => {
  for (const value of ['NODE_OPTIONS=--require=unexpected', 'CRAMSCHOOL_ALLOW_DISPOSABLE_SEED=1']) {
    assert.throws(() => loadLocalEnvironment('development', fixture(t, 'development', dev + value), {}), /Unsupported setting/)
  }
})
test('isolated test settings require explicit storage and secret', t => {
  const base = dev.replaceAll('development', 'test').replace('school_dev', 'school_test')
  assert.throws(() => loadLocalEnvironment('test', fixture(t, 'test', base), {}), /UPLOAD_DIR/)
  const dir = fixture(t, 'test', base + `UPLOAD_DIR=${path.join(os.tmpdir(), 'cram-test-storage')}\nSESSION_SECRET=${'x'.repeat(32)}\n`)
  assert.equal(getDatabaseConfig(loadLocalEnvironment('test', dir, {})).database, 'school_test')
})
test('launcher rejects extra arguments before spawning', () => {
  const result = spawnSync(process.execPath, [path.resolve(__dirname, '../scripts/local-env.js'), 'development', 'migrate', '--env', 'production'], { encoding: 'utf8' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /extra arguments/)
})
