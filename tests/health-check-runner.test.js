const assert = require('node:assert/strict')
const test = require('node:test')
const { isHealthCheck, runHealthCheck } = require('../scripts/health-check-runner')
function run(source, options = {}) {
  const logs = []
  const status = runHealthCheck('check-prepared', ['-e', source], {
    timeoutMs: 3000, stdio: 'ignore', log: line => logs.push(line), ...options
  })
  return { status, logs }
}
test('only read-only health actions are supervised', () => {
  for (const name of ['check-core', 'check-student', 'check-v3', 'check-prepared']) assert.equal(isHealthCheck(name), true)
  for (const name of ['dev', 'migrate', 'status', 'worker', 'worker-once', 'seed-student', '__proto__', 'constructor']) assert.equal(isHealthCheck(name), false)
  assert.throws(() => runHealthCheck('migrate', []), /Invalid health check/)
  for (const timeoutMs of [0, -1, Infinity, 30001]) assert.throws(() => run('', { timeoutMs }), /Invalid health check/)
})
test('a successful real child exits zero', () => {
  const { status, logs } = run('process.exit(0)')
  assert.equal(status, 0)
  assert.match(logs.at(-1), /PASS$/)
})
test('a failing real child preserves its exit code', () => {
  const { status, logs } = run('process.exit(7)')
  assert.equal(status, 7)
  assert.match(logs.at(-1), /CHECK_EXIT exit=7$/)
})
test('a real hung child is forcibly terminated and returns a distinct timeout code', () => {
  const { status, logs } = run("process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)", { timeoutMs: 250 })
  assert.equal(status, 124)
  assert.match(logs.at(-1), /TIMEOUT after 250ms/)
})
test('spawn errors are classified without raw messages', () => {
  const { status, logs } = run('', { spawn: () => ({ error: Object.assign(new Error('secret-value'), { code: 'ENOENT' }) }) })
  assert.equal(status, 1)
  assert.match(logs.at(-1), /SPAWN_ERROR$/)
  assert.ok(!logs.join(' ').includes('secret-value'))
})
test('signal termination is not mistaken for success', () => {
  const { status, logs } = run('', { spawn: () => ({ status: null, signal: 'SIGKILL' }) })
  assert.equal(status, 1)
  assert.match(logs.at(-1), /CHILD_TERMINATED$/)
})
