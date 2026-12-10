const path = require('node:path')
const { getSessionSecret } = require('../utils/sessionConfig')

const root = path.resolve(__dirname, '..')

function getEnvironment(env = process.env) {
  const name = env.NODE_ENV ?? 'development'
  if (!['development', 'test', 'production'].includes(name)) throw Error('Unsupported NODE_ENV.')
  if (env.CRAMSCHOOL_ENV !== name) throw Error('CRAMSCHOOL_ENV must match NODE_ENV.')
  return name
}

function required(env, key) {
  if (typeof env[key] !== 'string' || !env[key].trim()) throw Error(`${key} is required.`)
  return env[key]
}

// Keep standard packets for legacy MySQL compatibility.
function getMysqlCompatibilityFlags() {
  return ['-CLIENT_QUERY_ATTRIBUTES']
}

function getDatabaseConfig(env = process.env) {
  getEnvironment(env)
  const database = required(env, 'DB_NAME')
  if (!/^[a-zA-Z0-9_]+$/.test(database)) throw Error('DB_NAME must contain only letters, digits and underscores.')
  const port = env.DB_PORT ?? '3306'
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw Error('Invalid DB_PORT.')
  const timezone = env.DB_TIMEZONE ?? '+00:00'
  if (!/^[+-](?:0\d|1[0-3]):[0-5]\d$|^[+-]14:00$/.test(timezone)) throw Error('Invalid DB_TIMEZONE offset.')
  return {
    dialect: 'mysql', host: required(env, 'DB_HOST'), port: Number(port), database,
    username: required(env, 'DB_USER'), password: required(env, 'DB_PASSWORD'), timezone,
    logging: false,
    dialectOptions: {
      flags: ['-FOUND_ROWS', ...getMysqlCompatibilityFlags()]
    }
  }
}

function getStorageConfig(env = process.env) {
  const name = getEnvironment(env)
  const configured = env.UPLOAD_DIR
  if (name !== 'development' && !configured) throw Error('UPLOAD_DIR is required outside development.')
  if (configured !== undefined && !path.isAbsolute(configured)) throw Error('UPLOAD_DIR must be absolute.')
  const uploadDir = path.resolve(configured ?? path.join(root, 'upload'))
  const within = (parent, child) => {
    const rel = path.relative(parent, child)
    return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))
  }
  const legacy = name === 'development' && uploadDir === path.join(root, 'upload')
  if (!legacy && (within(root, uploadDir) || within(uploadDir, root))) throw Error('UPLOAD_DIR must be outside the project for custom storage.')
  // 暫存目錄不可放在對外提供的照片目錄內。
  const tempDir = uploadDir === path.join(root, 'upload') ? path.join(root, 'temp') : `${uploadDir}-temp`
  return { uploadDir, tempDir }
}

function getCalendarConfig(env = process.env) {
  getEnvironment(env)
  const flag = env.GOOGLE_CALENDAR_SYNC ?? '0'
  if (!['0', '1'].includes(flag)) throw Error('GOOGLE_CALENDAR_SYNC must be 0 or 1.')
  if (flag === '0') return { enabled: false }
  return { enabled: true, calendarId: required(env, 'GOOGLE_CALENDAR_ID'), namespace: required(env, 'GOOGLE_CALENDAR_NAMESPACE') }
}

function getAppConfig(env = process.env) {
  const name = getEnvironment(env)
  const storage = getStorageConfig(env)
  getCalendarConfig(env)
  const proxy = env.TRUST_PROXY_HOPS ?? '0'
  if (!['0', '1'].includes(proxy)) throw Error('TRUST_PROXY_HOPS must be 0 or 1.')
  if (name === 'test') required(env, 'SESSION_SECRET')
  return { ...storage, secureCookie: name === 'production', trustProxy: Number(proxy), sessionSecret: getSessionSecret(env) }
}

module.exports = { getEnvironment, getDatabaseConfig, getMysqlCompatibilityFlags, getStorageConfig, getCalendarConfig, getAppConfig }
