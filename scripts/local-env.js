// 僅供本機開發及隔離測試；正式環境仍由部署平台注入環境變數。
const fs = require('node:fs')
const path = require('node:path')
const { parseEnv } = require('node:util')
const { spawnSync } = require('node:child_process')
const { isHealthCheck, runHealthCheck } = require('./health-check-runner')
const { getDatabaseConfig, getAppConfig } = require('../config/runtime')

const root = path.resolve(__dirname, '..')
const keys = new Set([
  'NODE_ENV', 'CRAMSCHOOL_ENV', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER',
  'DB_PASSWORD', 'DB_TIMEZONE', 'SESSION_SECRET', 'TRUST_PROXY_HOPS', 'UPLOAD_DIR',
  'GOOGLE_CALENDAR_SYNC', 'GOOGLE_CALENDAR_ID', 'GOOGLE_CALENDAR_NAMESPACE',
  'CRAMSCHOOL_MYSQL_LOGIN_PATH'
])

function loadLocalEnvironment(name, directory = root, inherited = process.env) {
  if (!['development', 'test'].includes(name)) throw Error('Only development and test environment files are supported.')
  const filename = `.env.${name}`
  let contents
  try {
    contents = fs.readFileSync(path.join(directory, filename), 'utf8')
  } catch {
    const example = name === 'test' ? '.env.test.example' : '.env.example'
    throw Error(`Cannot read ${filename}. Copy ${example} and fill in the private settings first.`)
  }
  let file
  try { file = parseEnv(contents) } catch { throw Error(`Cannot parse ${filename}.`) }
  if (file.NODE_ENV !== name || file.CRAMSCHOOL_ENV !== name) {
    throw Error(`Both environment markers in ${filename} must be ${name}.`)
  }
  for (const key of Object.keys(file)) {
    if (!keys.has(key)) throw Error(`Unsupported setting in ${filename}: ${key}`)
  }
  // 不讓舊 PowerShell 或另一環境的 DB、上傳目錄、日曆設定混入。
  // Windows 的環境變數名稱不區分大小寫，故一併移除大小寫變體。
  const env = Object.fromEntries(Object.entries(inherited).filter(([key]) => !keys.has(key.toUpperCase())))
  Object.assign(env, file)
  getDatabaseConfig(env)
  getAppConfig(env)
  return env
}

function resolveBin(packageName, binName) {
  const manifest = require.resolve(`${packageName}/package.json`)
  const { bin } = require(manifest)
  const relative = typeof bin === 'string' ? bin : bin[binName]
  if (!relative) throw Error(`Missing executable: ${binName}`)
  return path.resolve(path.dirname(manifest), relative)
}

function commandArgs(name, action) {
  if (action === 'dev' && name === 'development') return [resolveBin('nodemon', 'nodemon'), 'app.js']
  if (action === 'status' || action === 'migrate') {
    return [resolveBin('sequelize-cli', 'sequelize-cli'), action === 'status' ? 'db:migrate:status' : 'db:migrate', '--env', name]
  }
  if (action === 'worker' || action === 'worker-once') return [path.join(root, 'scripts', 'worker.js'), ...(action === 'worker-once' ? ['--once'] : [])]
  if (action === 'check-student' && name === 'test') return [path.join(root, 'scripts', 'check-student.js')]
  if (action === 'seed-student' && name === 'test') return [path.join(root, 'scripts', 'seed-student-test.js')]
  if (action === 'check-v3' && name === 'test') return [path.join(root, 'scripts', 'check-v3.js')]
  if (action === 'check-core') return [path.join(root, 'scripts', 'check-core-relationships.js')]
  throw Error('Unsupported local command.')
}

function main(args = process.argv.slice(2)) {
  if (args.length !== 2) throw Error('Expected an environment and one supported command; extra arguments are not allowed.')
  const [name, action] = args
  const env = loadLocalEnvironment(name)
  const childArgs = commandArgs(name, action)
  if (isHealthCheck(action)) return runHealthCheck(action, childArgs, { cwd: root, env })
  const result = spawnSync(process.execPath, childArgs, { cwd: root, env, stdio: 'inherit', shell: false })
  if (result.error) throw Error('Unable to start the local command.')
  return result.status ?? 1
}

if (require.main === module) {
  try { process.exitCode = main() } catch (error) {
    process.stderr.write(`Local environment: ${error.message}\n`)
    process.exitCode = 1
  }
}
module.exports = { loadLocalEnvironment, main }
