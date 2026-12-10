'use strict'
// Explicit local-only entry points. Do not load app/models before the isolation check.
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { DB, ACCOUNT, requireCondition: expect, cleanChildEnvironment,
  assertGrantScope, readPartialRevokes } = require('./test-environment-policy')
const root = path.resolve(__dirname, '..')
const extras = ['student-fixture-plan', 'health-check-runner', 'local-env-templates',
  'test-environment-policy', 'job-runner', 'test-workspace'].map(name => `tests/${name}.test.js`)
const startCode = `const app = require('./app');
const server = require('node:http').createServer(app);
server.on('error', error => { console.error('TEST APP: ' + (error.code || 'LISTEN_FAILED')); process.exit(1); });
server.once('listening', () => {
  console.log('TEST APP: http://127.0.0.1:3100/signin');
  console.log('DATABASE: ' + process.env.DB_NAME);
});
server.listen(3100, '127.0.0.1');`
function parseAction(args) {
  const [action, confirm] = args
  expect((['suite', 'start'].includes(action) && args.length === 1) ||
    (action === 'credentials' && confirm === '--confirm' && args.length === 2), 'INVALID_ACTION_OR_CONFIRMATION')
  return action
}
function suiteArgs(script) {
  expect(typeof script === 'string' && /^node --test(?: tests\/[a-z0-9-]+\.test\.js)+$/.test(script), 'STUDENT_SUITE_REQUIRES_REVIEW')
  return ['--test', ...new Set([...script.split(' ').slice(2), ...extras])]
}
function fixtureUsers(users, teachers, tag) {
  expect(typeof tag === 'string' && /^TEST01-v\d+$/.test(tag), 'FIXTURE_TAG_REQUIRED')
  expect(users.length === 3 && teachers.length === 2, 'FIXTURE_ACCOUNT_COUNT_MISMATCH')
  const selected = ['ADMIN', 'USER1', 'USER2'].map((key, index) => {
    const name = `${tag}-${key}`, email = `${name.toLowerCase()}@example.invalid`
    const user = users.find(row => row.name === name && row.email === email)
    expect(user && Number.isSafeInteger(user.id) && user.id > 0 &&
      Number(user.isActive) === 1 && Number(user.isAdmin) === (index === 0 ? 1 : 0) &&
      Number.isSafeInteger(user.sessionVersion) && user.sessionVersion >= 1 && user.sessionVersion < 2147483647,
    'FIXTURE_ACCOUNT_MISMATCH')
    if (index === 0) expect(user.id === 1 && !teachers.some(t => t.UserId === user.id), 'FIXTURE_ADMIN_MISMATCH')
    else expect(teachers.some(t => t.UserId === user.id && t.name === `${tag}-TEACHER${index}` && Number(t.status) === 1), 'FIXTURE_TEACHER_MISMATCH')
    return user
  })
  expect(new Set(selected.map(u => u.id)).size === 3, 'FIXTURE_ACCOUNT_MISMATCH')
  return selected
}
async function prepareCredentials(db, tag, makeCredential) {
  const query = async (sql, values = []) => (await db.query({ sql, timeout: 5000 }, values))[0]
  await query('START TRANSACTION')
  try {
    const locks = await query('SELECT id FROM AccountWrites WHERE id = 1 FOR UPDATE')
    expect(locks.length === 1 && Number(locks[0].id) === 1, 'ACCOUNT_WRITE_LOCK_MISSING')
    const users = await query('SELECT id, name, email, isAdmin, isActive, sessionVersion FROM Users ORDER BY id FOR UPDATE')
    const teachers = await query('SELECT UserId, name, status FROM Teachers ORDER BY id FOR UPDATE')
    const selected = fixtureUsers(users, teachers, tag)
    const output = []
    for (const user of selected) {
      const { password, hash } = await makeCredential()
      const result = await query('UPDATE Users SET password = ?, sessionVersion = sessionVersion + 1, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND sessionVersion = ?', [hash, user.id, user.sessionVersion])
      expect(result.affectedRows === 1, 'FIXTURE_PASSWORD_UPDATE_FAILED')
      output.push({ email: user.email, role: Number(user.isAdmin) === 1 ? 'Admin' : 'Teacher', password })
    }
    await query('COMMIT')
    return output
  } catch (error) {
    // A lost COMMIT acknowledgement may be ambiguous; never claim rollback succeeded.
    try { await query('ROLLBACK') } catch { /* connection is destroyed by caller */ }
    throw error
  }
}
async function credentials(env) {
  const mysql = require('mysql2/promise')
  const bcrypt = require('bcryptjs')
  const { TAG } = require('../tests/fixtures/student-data')
  const db = await mysql.createConnection({ host: env.DB_HOST, port: Number(env.DB_PORT || 3306), user: env.DB_USER,
    password: env.DB_PASSWORD, database: DB, connectTimeout: 5000, flags: require('../config/runtime').getMysqlCompatibilityFlags() })
  try {
    const [[identity]] = await db.query({ sql: 'SELECT DATABASE() AS db, CURRENT_USER() AS account, CURRENT_ROLE() AS role, @@GLOBAL.partial_revokes AS partialRevokes', timeout: 5000 })
    expect(identity.db === DB && identity.account === ACCOUNT, 'UNEXPECTED_TEST_DATABASE_IDENTITY')
    const [grants] = await db.query({ sql: 'SHOW GRANTS', timeout: 5000 })
    assertGrantScope(grants.map(row => Object.values(row)[0]), readPartialRevokes(identity.partialRevokes), identity.role)
    const [[lock]] = await db.query({ sql: 'SELECT GET_LOCK(?, 0) AS acquired', timeout: 5000 }, ['cramschool:student-fixture:v1'])
    expect(Number(lock.acquired) === 1, 'FIXTURE_ALREADY_RUNNING')
    const result = await prepareCredentials(db, TAG, async () => {
      const password = 'Aa1!' + randomBytes(12).toString('hex')
      return { password, hash: await bcrypt.hash(password, 10) }
    })
    console.log('SUCCESS: fixture credentials updated; old sessions invalidated. Keep these passwords private.')
    console.table(result)
  } finally { db.destroy() }
}
async function main(args = process.argv.slice(2)) {
  const action = parseAction(args)
  if (action === 'credentials') expect(process.stdout.isTTY, 'INTERACTIVE_TERMINAL_REQUIRED')
  const env = cleanChildEnvironment(await require('./test-environment').inspect({ requireMigrated: true }))
  if (action === 'credentials') { await credentials(env); return 0 }
  const childArgs = action === 'start' ? ['-e', startCode] : suiteArgs(require('../package.json').scripts['test:student'])
  const result = spawnSync(process.execPath, childArgs, { cwd: root, env, stdio: 'inherit', shell: false })
  expect(!result.error, 'CHILD_START_FAILED')
  return result.status ?? 1
}
if (require.main === module) main().then(code => { process.exitCode = code }).catch(error => {
  const safe = /^[A-Z][A-Z0-9_]*$/.test(error.message || '') ? error.message : (/^[A-Z][A-Z0-9_]*$/.test(error.code || '') ? error.code : 'UNEXPECTED_ERROR')
  console.error('[test-workspace] FAIL:', safe)
  process.exitCode = 1
})
module.exports = { parseAction, suiteArgs, fixtureUsers, prepareCredentials, startCode }
