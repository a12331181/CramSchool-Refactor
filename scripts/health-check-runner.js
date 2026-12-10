// Bound only explicitly selected read-only health checks, never app/worker/migrate/seed.
const { spawnSync } = require('node:child_process')
const TIMEOUT_MS = Object.freeze({
  'check-core': 60000,
  'check-v3': 120000,
  'check-student': 120000,
  'check-prepared': 30000
})
const report = message => process.stderr.write(message + '\n')
function isHealthCheck(action) { return Object.hasOwn(TIMEOUT_MS, action) }
function runHealthCheck(action, args, { cwd, env, timeoutMs = TIMEOUT_MS[action], stdio = 'inherit', log = report, spawn = spawnSync } = {}) {
  if (!isHealthCheck(action) || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > TIMEOUT_MS[action]) {
    throw Error('Invalid health check or timeout.')
  }
  log(`[health:${action}] START timeout=${timeoutMs}ms`)
  const result = spawn(process.execPath, args, { cwd, env, stdio, shell: false, timeout: timeoutMs, killSignal: 'SIGKILL' })
  if (result.error) {
    if (result.error.code === 'ETIMEDOUT') {
      log(`[health:${action}] FAIL TIMEOUT after ${timeoutMs}ms; child terminated`)
      return 124
    }
    log(`[health:${action}] FAIL SPAWN_ERROR`)
    return 1
  }
  if (result.signal || !Number.isInteger(result.status)) {
    log(`[health:${action}] FAIL CHILD_TERMINATED`)
    return 1
  }
  if (result.status !== 0) {
    log(`[health:${action}] FAIL CHECK_EXIT exit=${result.status}`)
    return result.status
  }
  log(`[health:${action}] PASS`)
  return 0
}
function stage(action, name) { report(`[health:${action}] STAGE ${name}`) }
function failure(action, name, error) {
  // Do not print raw driver errors, SQL, credentials or row values.
  const code = error?.code ?? error?.original?.code
  const safe = typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(code) ? ` code=${code}` : ''
  report(`[health:${action}] FAIL stage=${name}${safe}`)
}
module.exports = { isHealthCheck, runHealthCheck, stage, failure }
