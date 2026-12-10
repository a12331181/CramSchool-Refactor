// Pure policy shared by the local test environment CLI and its regression tests.
const path = require('node:path')
const fs = require('node:fs')
const { randomBytes } = require('node:crypto')
const DB = 'cram_school_test'
const ACCOUNT = `${DB}@localhost`
const ADMIN_KEYS = ['CRAMSCHOOL_TEST_ADMIN_USER', 'CRAMSCHOOL_TEST_ADMIN_PASSWORD']
const SEED_KEYS = ['CRAMSCHOOL_ALLOW_DISPOSABLE_SEED', 'CRAMSCHOOL_SEED_DB']
function requireCondition(ok, code) { if (!ok) throw Error(code) }
function exists(filename) {
  try { fs.lstatSync(filename); return true } catch (error) { if (error.code === 'ENOENT') return false; throw error }
}
function realLocation(filename) {
  const absolute = path.resolve(filename)
  if (exists(absolute)) return fs.realpathSync(absolute)
  const parent = path.dirname(absolute)
  if (parent === absolute) throw Error('STORAGE_ROOT_UNAVAILABLE')
  return path.join(realLocation(parent), path.basename(absolute))
}
function overlaps(a, b) {
  const within = (parent, child) => {
    const relative = path.relative(parent, child)
    return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
  }
  return within(a, b) || within(b, a)
}
function assertTestEnvironment(env) {
  requireCondition(env.NODE_ENV === 'test' && env.CRAMSCHOOL_ENV === 'test', 'TEST_MARKERS_REQUIRED')
  requireCondition(env.DB_NAME === DB && env.DB_USER === DB, 'TEST_IDENTITY_REQUIRED')
  requireCondition(['localhost', '127.0.0.1', '::1'].includes(env.DB_HOST), 'LOCAL_MYSQL_REQUIRED')
  requireCondition(env.DB_TIMEZONE === '+00:00' && env.GOOGLE_CALENDAR_SYNC === '0', 'TEST_TIMEZONE_OR_CALENDAR_UNSAFE')
  requireCondition(env.TRUST_PROXY_HOPS === undefined || env.TRUST_PROXY_HOPS === '0', 'TEST_PROXY_UNSAFE')
  requireCondition(typeof env.UPLOAD_DIR === 'string' && path.isAbsolute(env.UPLOAD_DIR), 'TEST_STORAGE_REQUIRED')
  requireCondition(typeof env.DB_PASSWORD === 'string' && !!env.DB_PASSWORD.trim() && typeof env.SESSION_SECRET === 'string' && !!env.SESSION_SECRET.trim(), 'TEST_SECRETS_REQUIRED')
}
function cleanChildEnvironment(env, seed = false) {
  const blocked = new Set([...ADMIN_KEYS, ...SEED_KEYS])
  const child = Object.fromEntries(Object.entries(env).filter(([key]) => !blocked.has(key.toUpperCase())))
  if (seed) { child.CRAMSCHOOL_ALLOW_DISPOSABLE_SEED = '1'; child.CRAMSCHOOL_SEED_DB = DB }
  return child
}
function readPartialRevokes(value) {
  if ([1, '1', 'ON', true].includes(value)) return true
  if ([0, '0', 'OFF', false].includes(value)) return false
  throw Error('UNKNOWN_PARTIAL_REVOKES_MODE')
}
function grantSchema(partialRevokes) { return partialRevokes ? DB : DB.replace(/_/g, '\\_') }
function assertGrantScope(grants, partialRevokes, role) {
  requireCondition(role === 'NONE', 'ACTIVE_MYSQL_ROLE_REQUIRES_REVIEW')
  let scoped = false
  const schema = '`' + grantSchema(partialRevokes) + '`.*'
  const recipient = ' TO `' + DB + '`@`localhost`'
  for (const grant of grants) {
    requireCondition(typeof grant === 'string' && grant.endsWith(recipient), 'UNSAFE_GRANT_SCOPE')
    const statement = grant.slice(0, -recipient.length)
    if (statement === 'GRANT USAGE ON *.*') continue
    const suffix = ' ON ' + schema
    requireCondition(statement.startsWith('GRANT ') && statement.endsWith(suffix), 'UNSAFE_GRANT_SCOPE')
    const privileges = statement.slice(6, -suffix.length)
    requireCondition(/^[A-Z ]+(?:, [A-Z ]+)*$/.test(privileges) && !privileges.includes('GRANT OPTION'), 'UNSAFE_GRANT_SCOPE')
    scoped = true
  }
  requireCondition(scoped, 'MISSING_TEST_SCHEMA_GRANT')
}
function newSettings(uploadDir) {
  requireCondition(path.isAbsolute(uploadDir) && !/[\r\n"#]/.test(uploadDir), 'UNSAFE_STORAGE_PATH')
  const password = randomBytes(32).toString('hex')
  const session = randomBytes(32).toString('hex')
  return { password, contents: [
    'NODE_ENV=test', 'CRAMSCHOOL_ENV=test', 'DB_HOST=127.0.0.1', 'DB_PORT=3306',
    `DB_NAME=${DB}`, `DB_USER=${DB}`, `DB_PASSWORD=${password}`, "DB_TIMEZONE='+00:00'",
    `SESSION_SECRET=${session}`, 'TRUST_PROXY_HOPS=0', `UPLOAD_DIR="${uploadDir.replace(/\\/g, '/')}"`,
    'GOOGLE_CALENDAR_SYNC=0', ''
  ].join('\n') }
}
function writeNewSettings(filename, contents) { fs.writeFileSync(filename, contents, { flag: 'wx', mode: 0o600 }) }
function assertVacant(schemaCount, accountCount) { requireCondition(schemaCount === 0 && accountCount === 0, 'EXISTING_DB_OR_ACCOUNT_REQUIRES_MANUAL_REVIEW') }
module.exports = { DB, ACCOUNT, requireCondition, exists, realLocation, overlaps, assertTestEnvironment, cleanChildEnvironment, readPartialRevokes, grantSchema, assertGrantScope, newSettings, writeNewSettings, assertVacant }
