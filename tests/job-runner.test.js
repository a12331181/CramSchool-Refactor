const test = require('node:test')
const assert = require('node:assert/strict')
const { runCycle, runWorker, validateJobs, RetryableJobError, INTERVAL_MS } = require('../jobs/runner')
const { createJobLock, jobLockName } = require('../jobs/mysqlLock')
const lock = async (name, work) => { await work(); return { acquired: true } }
const job = (name, run) => ({ name, run })
test('empty registry never connects or waits, validates duplicate registrations', async () => {
  const events = []; await runWorker({ jobs: [], withLock: () => assert.fail(), wait: () => assert.fail(), log: e => events.push(e) })
  assert.deepEqual(events, [{ status: 'no-jobs' }]); assert.throws(() => validateJobs([job('a', lock), job('a', lock)])); assert.throws(() => validateJobs([job('a\n', lock)]))
})
test('busy and failed jobs do not block subsequent jobs; errors do not leak', async () => {
  const events = [], calls = []
  const results = await runCycle({ jobs: [job('busy', () => assert.fail()), job('bad', () => { throw Error('private data') }), job('good', () => calls.push('good'))],
    withLock: (name, work) => name === 'busy' ? { acquired: false } : lock(name, work), log: e => events.push(e) })
  assert.deepEqual(results.map(r => r.status), ['busy', 'failed', 'completed']); assert.deepEqual(calls, ['good']); assert.ok(!JSON.stringify(events).includes('private data'))
})
test('explicit safe retry only, at most three attempts and bounded backoff', async () => {
  let attempts = 0; const waits = [], events = []
  const results = await runCycle({ jobs: [job('retry', () => { attempts++; throw new RetryableJobError() })], withLock: lock,
    wait: async n => waits.push(n), jitter: () => 0, log: e => events.push(e) })
  assert.equal(attempts, 3); assert.deepEqual(waits, [250, 500]); assert.deepEqual(events.map(e => e.status), ['retry', 'retry', 'failed']); assert.equal(results[0].status, 'failed')
})
test('worker cycles sequentially and stops after active job on shutdown', async () => {
  const controller = new AbortController(); const waits = [], calls = []
  await runWorker({ jobs: [job('one', async () => { calls.push('one'); if (calls.length === 3) controller.abort() }), job('two', () => calls.push('two'))],
    signal: controller.signal, withLock: lock, log: () => {}, now: () => 100, wait: async n => waits.push(n) })
  assert.deepEqual(calls, ['one', 'two', 'one']); assert.deepEqual(waits, [INTERVAL_MS])
})
function fixture({ acquired = 1, released = 1, acquireError = false, releaseError = false } = {}) {
  const events = []
  const connection = {
    async query({ sql, timeout, values }, params = values) {
      events.push({ sql, timeout, params })
      if (sql.includes('GET_LOCK')) {
        if (acquireError) throw Error('connection lost')
        return [[{ acquired }]]
      }
      if (releaseError) throw Error('connection lost')
      return [[{ released }]]
    },
    async end() { events.push('end') },
    destroy() { events.push('destroy') }
  }
  return { events, run: createJobLock({ database: 'school_test', connect: async () => connection }) }
}
test('named lock is scoped, acquired and released on dedicated connection even on handler failure', async () => {
  const f = fixture(); assert.notEqual(jobLockName('a', 'job'), jobLockName('b', 'job')); assert.ok(jobLockName('a', 'job').length <= 64)
  await assert.rejects(f.run('job', () => { throw new RetryableJobError() }), RetryableJobError)
  const params = [jobLockName('school_test', 'job')]
  assert.deepEqual(f.events, [
    { sql: 'SELECT GET_LOCK(?, 0) AS acquired', timeout: 5000, params },
    { sql: 'SELECT RELEASE_LOCK(?) AS released', timeout: 5000, params },
    'end'
  ])
})
test('lock contention does not run job and uncertain acquisition destroys connection', async () => {
  const busy = fixture({ acquired: 0 }); assert.deepEqual(await busy.run('job', () => assert.fail()), { acquired: false }); assert.equal(busy.events[1], 'end')
  for (const f of [fixture({ acquired: null }), fixture({ acquireError: true })]) { await assert.rejects(f.run('job', () => assert.fail())); assert.equal(f.events.at(-1), 'destroy') }
})
test('unconfirmed release destroys connection and suppresses immediate retries', async () => {
  for (const f of [fixture({ released: null }), fixture({ releaseError: true })]) { await assert.rejects(f.run('job', () => { throw new RetryableJobError() }), /cleanup failed/); assert.equal(f.events.at(-1), 'destroy') }
})
