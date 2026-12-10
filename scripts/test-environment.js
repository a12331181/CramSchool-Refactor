// Local only. Never reset a database, account, password, or existing .env.test.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { randomBytes } = require('node:crypto')
const { parseEnv } = require('node:util')
const { spawnSync } = require('node:child_process')
const { DB, ACCOUNT, requireCondition: expect, exists, realLocation, overlaps, assertTestEnvironment,
  cleanChildEnvironment, readPartialRevokes, grantSchema, assertGrantScope, newSettings, writeNewSettings, assertVacant } = require('./test-environment-policy')
const root = path.resolve(__dirname, '..')
const filename = path.join(root, '.env.test')
let stage = 'arguments'
const log = message => console.log(`[env:test] ${message}`)
const query = async (db, sql, values = []) => (await db.query({ sql, timeout: 5000 }, values))[0]
function settings() {
  expect(exists(filename) && fs.lstatSync(filename).isFile(), 'TEST_SETTINGS_REQUIRED')
  const env = require('./local-env').loadLocalEnvironment('test', root)
  assertTestEnvironment(env)
  const { getStorageConfig } = require('../config/runtime')
  const testStorage = getStorageConfig(env)
  for (const storage of [testStorage.uploadDir, testStorage.tempDir]) {
    expect(!overlaps(realLocation(root), realLocation(storage)), 'STORAGE_INSIDE_PROJECT')
  }
  // Compare existing local development/production files without printing their contents.
  for (const name of ['development', 'production']) {
    const other = path.join(root, `.env.${name}`)
    if (!exists(other)) continue
    const parsed = parseEnv(fs.readFileSync(other, 'utf8'))
    expect(parsed.DB_NAME?.toLowerCase() !== DB && parsed.DB_USER?.toLowerCase() !== DB, 'SHARED_DATABASE_CONFIGURATION')
    expect(!parsed.DB_PASSWORD || parsed.DB_PASSWORD !== env.DB_PASSWORD, 'SHARED_DATABASE_PASSWORD')
    expect(!parsed.SESSION_SECRET || parsed.SESSION_SECRET !== env.SESSION_SECRET, 'SHARED_SESSION_SECRET')
    const otherUpload = parsed.UPLOAD_DIR || path.join(root, 'upload')
    if (parsed.UPLOAD_DIR) expect(path.isAbsolute(otherUpload), 'OTHER_STORAGE_REQUIRES_REVIEW')
    const otherTemp = parsed.UPLOAD_DIR ? `${otherUpload}-temp` : path.join(root, 'temp')
    for (const a of [testStorage.uploadDir, testStorage.tempDir]) for (const b of [otherUpload, otherTemp]) {
      expect(!overlaps(a, b), 'SHARED_STORAGE_CONFIGURATION')
      expect(!overlaps(realLocation(a), realLocation(b)), 'SHARED_STORAGE_CONFIGURATION')
    }
  }
  return env
}
async function connect(options) {
  return require('mysql2/promise').createConnection({ ...options, connectTimeout: 5000,
    flags: require('../config/runtime').getMysqlCompatibilityFlags() })
}
async function inspect({ requireMigrated = false } = {}) {
  stage = 'settings'
  const env = settings()
  log('PASS: local test settings')
  stage = 'test connection'
  const db = await connect({ host: env.DB_HOST, port: Number(env.DB_PORT || 3306), user: env.DB_USER, password: env.DB_PASSWORD, database: DB })
  try {
    const [identity] = await query(db, 'SELECT DATABASE() AS db, CURRENT_USER() AS account, CURRENT_ROLE() AS role, @@GLOBAL.partial_revokes AS partialRevokes')
    expect(identity.db === DB && identity.account === ACCOUNT, 'UNEXPECTED_TEST_DATABASE_IDENTITY')
    log('PASS: database identity')
    stage = 'grant scope'
    const grants = (await query(db, 'SHOW GRANTS')).map(row => Object.values(row)[0])
    assertGrantScope(grants, readPartialRevokes(identity.partialRevokes), identity.role)
    log('PASS: schema-only grants (no global privileges or grant option)')
    stage = 'migration state'
    const tables = await query(db, 'SHOW FULL TABLES WHERE Table_type = \'BASE TABLE\'')
    const hasMeta = tables.some(row => String(Object.values(row)[0]).toLowerCase() === 'sequelizemeta')
    const applied = hasMeta ? (await query(db, 'SELECT name FROM SequelizeMeta')).map(row => row.name) : []
    const expected = fs.readdirSync(path.join(root, 'migrations')).filter(name => name.endsWith('.js'))
    const pending = expected.filter(name => !applied.includes(name))
    const unknown = applied.filter(name => !expected.includes(name))
    log(`Migrations: applied=${applied.length} pending=${pending.length} unknown=${unknown.length}`)
    if (requireMigrated) expect(expected.length > 0 && !pending.length && !unknown.length, 'MIGRATIONS_NOT_CURRENT')
    return env
  } finally { db.destroy() }
}
function run(label, args, env, seed = false) {
  stage = label
  log(`START: ${label}`)
  const result = spawnSync(process.execPath, args, { cwd: root, env: cleanChildEnvironment(env, seed), stdio: 'inherit', shell: false })
  expect(!result.error && result.status === 0, 'CHILD_COMMAND_FAILED')
}
function local(action, env, seed = false) { run(action, ['scripts/local-env.js', 'test', action], env, seed) }
async function verify() {
  const env = await inspect({ requireMigrated: true })
  run('prepared', ['scripts/check-mysql-prepared.js'], env)
  for (const action of ['check-core', 'check-v3', 'check-student']) local(action, env)
  log('SUCCESS: test environment verification')
}
async function init(confirm) {
  if (exists(filename)) {
    await inspect()
    log('EXISTING: no changes made; use verify or the documented manual resume steps')
    return
  }
  expect(confirm, 'FRESH_INIT_REQUIRES_CONFIRM')
  stage = 'admin preflight'
  const password = process.env.CRAMSCHOOL_TEST_ADMIN_PASSWORD
  const user = process.env.CRAMSCHOOL_TEST_ADMIN_USER || 'root'
  expect(typeof password === 'string' && !!password, 'ADMIN_PASSWORD_REQUIRED')
  expect(user !== DB, 'ADMIN_ACCOUNT_REQUIRED')
  const base = path.join(os.homedir(), '.cramschool-test', randomBytes(12).toString('hex'))
  const upload = path.join(base, 'uploads')
  const generated = newSettings(upload)
  const db = await connect({ host: '127.0.0.1', port: 3306, user, password })
  try {
    const [lock] = await query(db, 'SELECT GET_LOCK(?, 0) AS acquired', ['cramschool:local-test-init'])
    expect(Number(lock.acquired) === 1, 'INIT_LOCK_BUSY')
    expect(!exists(filename), 'TEST_SETTINGS_ALREADY_EXIST')
    const [schema] = await query(db, 'SELECT COUNT(*) AS total FROM information_schema.SCHEMATA WHERE LOWER(SCHEMA_NAME) = ?', [DB])
    const [account] = await query(db, 'SELECT COUNT(*) AS total FROM mysql.user WHERE LOWER(User) = ?', [DB])
    assertVacant(Number(schema.total), Number(account.total))
    const [mode] = await query(db, 'SELECT @@GLOBAL.partial_revokes AS partialRevokes')
    stage = 'write new test settings'
    // Keep credentials if a later DDL fails; never replace or delete the file automatically.
    writeNewSettings(filename, generated.contents)
    settings()
    expect(!overlaps(root, upload), 'STORAGE_INSIDE_PROJECT')
    fs.mkdirSync(base, { recursive: true, mode: 0o700 })
    fs.mkdirSync(upload, { mode: 0o700 })
    fs.mkdirSync(`${upload}-temp`, { mode: 0o700 })
    stage = 'create database'
    await query(db, 'CREATE DATABASE `cram_school_test` CHARACTER SET utf8mb4')
    stage = 'create account'
    // The generated secret is hex only; not accepted from user input or printed.
    await query(db, `CREATE USER 'cram_school_test'@'localhost' IDENTIFIED BY '${generated.password}'`)
    stage = 'grant test schema'
    await query(db, 'GRANT ALL PRIVILEGES ON `' + grantSchema(readPartialRevokes(mode.partialRevokes)) + "`.* TO 'cram_school_test'@'localhost'")
    log('PASS: new database and account provisioned')
  } finally { db.destroy() }
  const env = await inspect()
  expect(env.DB_HOST === '127.0.0.1' && env.DB_PORT === '3306' && env.DB_PASSWORD === generated.password, 'FRESH_SETTINGS_CHANGED')
  // Pass the already validated environment directly for write operations, rather than reloading a possibly edited file.
  const manifest = require.resolve('sequelize-cli/package.json')
  const { bin } = require(manifest)
  const cli = path.resolve(path.dirname(manifest), typeof bin === 'string' ? bin : bin['sequelize-cli'])
  run('migrate', [cli, 'db:migrate', '--env', 'test'], env)
  const migrated = await inspect({ requireMigrated: true })
  expect(migrated.DB_HOST === env.DB_HOST && migrated.DB_PORT === env.DB_PORT && migrated.DB_PASSWORD === env.DB_PASSWORD, 'FRESH_SETTINGS_CHANGED')
  run('seed-student', ['scripts/seed-student-test.js'], env, true)
  await verify()
}
async function main(args = process.argv.slice(2)) {
  const [action, confirm] = args
  expect(['inspect', 'init', 'verify'].includes(action) && (args.length === 1 || (args.length === 2 && action === 'init' && confirm === '--confirm')), 'INVALID_ARGUMENTS')
  if (action === 'inspect') { await inspect(); log('SUCCESS: read-only inspection') }
  else if (action === 'verify') await verify()
  else await init(confirm === '--confirm')
}
if (require.main === module) main().catch(error => {
  const safe = /^[A-Z][A-Z0-9_]*$/.test(error.message || '') ? error.message : (/^[A-Z][A-Z0-9_]*$/.test(error.code || '') ? error.code : 'UNEXPECTED_ERROR')
  console.error(`[env:test] FAIL: ${stage}: ${safe}`)
  console.error('[env:test] No automatic reset or deletion. Review existing state before retrying.')
  process.exitCode = 1
})

module.exports = { inspect }
