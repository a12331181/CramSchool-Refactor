const test = require('node:test')
const assert = require('node:assert/strict')
const { Readable } = require('node:stream')
const { initializeAdministrator, readPassword } = require('../scripts/admin-init')
const { validateAdminIdentity, validateBootstrapPassword } = require('../utils/bootstrapPolicy')
const { assertSeedAllowed, getSeedPassword, refuseSeedUndo, withEmptySeedTable } = require('../utils/seedSafety')

const password = 'test-only Strong! 47'
const input = { database: 'cramschool_test', name: 'Test admin', email: 'TEST@example.com', password, hashPassword: async () => 'fake-hash-for-test' }
function fakeConnection({ admin = false, existing = false, failInsert = false, acquired = 1 } = {}) {
  const calls = []
  return { calls, async beginTransaction() { calls.push('begin') }, async commit() { calls.push('commit') }, async rollback() { calls.push('rollback') },
    async execute(sql, params) {
      if (sql.includes('GET_LOCK')) { calls.push('lock'); return [[{ acquired }]] }
      if (sql.includes('RELEASE_LOCK')) { calls.push('release'); return [[]] }
      if (sql.includes('isAdmin = 1')) { calls.push('check-admin'); return [admin ? [{ id: 1 }] : []] }
      if (sql.includes('WHERE email')) { calls.push('check-email'); assert.deepEqual(params, ['test@example.com']); return [existing ? [{ id: 2 }] : []] }
      if (sql.startsWith('INSERT')) {
        calls.push('insert'); assert.equal(params[2], 'fake-hash-for-test'); assert.ok(!params.includes(password))
        if (failInsert) throw Error('simulated failure')
        return [{ insertId: 3 }]
      }
      assert.fail('unexpected SQL')
    }
  }
}
test('bootstrap identity and password constraints', () => {
  assert.deepEqual(validateAdminIdentity({ email: ' Test@Example.com ', name: ' Admin ' }), { email: 'test@example.com', name: 'Admin' })
  for (const value of ['short', 'password12345', 'a'.repeat(12), '密'.repeat(25), 'long enough\nnewline']) assert.throws(() => validateBootstrapPassword(value))
  assert.throws(() => validateAdminIdentity({ name: 'Admin', email: 'bad@example' }))
  assert.equal(validateBootstrapPassword(password), password)
})
test('stdin accepts one bounded secret line', async () => {
  assert.equal(await readPassword(Readable.from([Buffer.from(password + '\n')])), password)
  await assert.rejects(readPassword(Readable.from([password + '\nextra'])))
  await assert.rejects(readPassword(Readable.from(['x'.repeat(257)])))
})
test('creates first admin with lock held until commit', async () => {
  const connection = fakeConnection()
  assert.equal(await initializeAdministrator({ ...input, connection }), 'CREATED')
  assert.deepEqual(connection.calls, ['lock', 'begin', 'check-admin', 'check-email', 'insert', 'commit', 'release'])
})
test('existing administrator is never recreated or reset', async () => {
  const connection = fakeConnection({ admin: true })
  assert.equal(await initializeAdministrator({ ...input, connection, hashPassword: () => assert.fail() }), 'ALREADY_INITIALIZED')
  assert.deepEqual(connection.calls, ['lock', 'begin', 'check-admin', 'commit', 'release'])
})
test('existing non-admin email is not promoted', async () => {
  const connection = fakeConnection({ existing: true })
  await assert.rejects(initializeAdministrator({ ...input, connection }), /EMAIL_ALREADY_EXISTS/)
  assert.deepEqual(connection.calls, ['lock', 'begin', 'check-admin', 'check-email', 'rollback', 'release'])
})
test('lock failure and insert failure do not proceed or leave a transaction', async () => {
  const blocked = fakeConnection({ acquired: 0 })
  await assert.rejects(initializeAdministrator({ ...input, connection: blocked }), /LOCK_UNAVAILABLE/)
  assert.deepEqual(blocked.calls, ['lock'])
  const failure = fakeConnection({ failInsert: true })
  await assert.rejects(initializeAdministrator({ ...input, connection: failure }))
  assert.deepEqual(failure.calls.slice(-2), ['rollback', 'release'])
})
const seedEnv = { NODE_ENV: 'test', CRAMSCHOOL_ENV: 'test', DB_NAME: 'test_only', CRAMSCHOOL_ALLOW_DISPOSABLE_SEED: '1', CRAMSCHOOL_SEED_DB: 'test_only', CRAMSCHOOL_SEED_PASSWORD: password }
test('seed policy requires explicit disposable environment and refuses destructive undo', () => {
  assert.doesNotThrow(() => assertSeedAllowed(seedEnv))
  assert.equal(getSeedPassword(seedEnv), password)
  assert.throws(() => assertSeedAllowed({ ...seedEnv, NODE_ENV: 'production', CRAMSCHOOL_ENV: 'production' }))
  assert.throws(() => assertSeedAllowed({ ...seedEnv, CRAMSCHOOL_SEED_DB: 'wrong' }))
  assert.throws(() => assertSeedAllowed({ ...seedEnv, CRAMSCHOOL_ALLOW_DISPOSABLE_SEED: '0' }))
  assert.throws(refuseSeedUndo)
})
test('seed guard verifies actual DB and refuses nonempty tables', async () => {
  const old = Object.fromEntries(Object.keys(seedEnv).map(key => [key, process.env[key]]))
  Object.assign(process.env, seedEnv)
  try {
    const make = (dbName, rows) => ({ sequelize: { transaction: fn => fn('tx'), query: async (sql, options) => {
      assert.equal(options.transaction, 'tx')
      return sql.startsWith('SELECT DATABASE') ? [{ dbName }] : rows
    } } })
    await assert.rejects(withEmptySeedTable(make('wrong', []), 'Users', () => assert.fail()))
    await assert.rejects(withEmptySeedTable(make('test_only', [{ id: 1 }]), 'Users', () => assert.fail()))
    assert.equal(await withEmptySeedTable(make('test_only', []), 'Users', tx => tx), 'tx')
  } finally {
    for (const [key, value] of Object.entries(old)) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
  }
})
