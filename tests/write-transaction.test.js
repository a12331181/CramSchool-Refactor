const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { runWriteTransaction, isRetryableLockError, TransactionOutcomeError } = require('../utils/writeTransaction')
const { isRequestKey, digestOrderedRequest, isWritableVersion } = require('../utils/writeRequest')

const error = code => Object.assign(Error('driver failure'), { original: { code } })
function fixture({ commitError, rollbackError, beginError, dialect = 'mysql' } = {}) {
  const events = [], transactions = [], durable = [], waits = []
  const sequelize = { getDialect: () => dialect, async transaction(options) {
    events.push('begin'); if (beginError) throw beginError
    assert.equal(options.isolationLevel, 'rc')
    const pending = []
    const tx = { pending, async commit() {
      events.push('commit'); if (commitError) throw commitError
      durable.push(...pending)
    }, async rollback() {
      events.push('rollback'); if (rollbackError || this.finished) throw rollbackError ?? Error('finished')
      pending.length = 0; this.finished = 'rollback'
    } }
    transactions.push(tx); return tx
  } }
  return { events, transactions, durable, waits, run: work => runWriteTransaction(sequelize, { isolationLevel: 'rc' }, work, { wait: async ms => waits.push(ms) }) }
}

test('success commits once and returns the exact result', async () => {
  const f = fixture(); const result = { ok: true, id: 1 }
  assert.equal(await f.run(async tx => { tx.pending.push(1); return result }), result)
  assert.deepEqual(f.events, ['begin', 'commit']); assert.deepEqual(f.durable, [1])
})
test('business rejection rolls back even if the callback already wrote', async () => {
  const f = fixture(); const result = { ok: false, code: 'BILL_VERSION_CONFLICT' }
  assert.equal(await f.run(async tx => { tx.pending.push(1); return result }), result)
  assert.deepEqual(f.events, ['begin', 'rollback']); assert.deepEqual(f.durable, [])
})
for (const code of ['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']) {
  test(`${code} retries a fresh transaction only after rollback`, async () => {
    const f = fixture(); let calls = 0
    const result = await f.run(async tx => {
      tx.pending.push('payment', 'audit'); if (++calls === 1) throw error(code)
      return { ok: true }
    })
    assert.equal(result.ok, true); assert.equal(f.transactions.length, 2)
    assert.notEqual(f.transactions[0], f.transactions[1]); assert.deepEqual(f.durable, ['payment', 'audit'])
    assert.deepEqual(f.events, ['begin', 'rollback', 'begin', 'commit']); assert.ok(f.waits[0] >= 25 && f.waits[0] <= 50)
  })
}
test('MySQL deadlock already rolled back by driver does not rollback twice', async () => {
  const f = fixture(); let attempts = 0
  await f.run(async tx => {
    if (++attempts === 1) { await tx.rollback(); throw error('ER_LOCK_DEADLOCK') }
    return { ok: true }
  })
  assert.deepEqual(f.events, ['begin', 'rollback', 'begin', 'commit'])
})
test('finished timeout is not accepted as proof of rollback', async () => {
  const f = fixture(); await assert.rejects(f.run(async tx => {
    tx.finished = 'rollback'; throw error('ER_LOCK_WAIT_TIMEOUT')
  }), e => e instanceof TransactionOutcomeError && e.phase === 'rollback')
  assert.equal(f.transactions.length, 1)
})
test('at most three attempts; never sleeps after last failure', async () => {
  const f = fixture(); const failure = error('ER_LOCK_DEADLOCK')
  await assert.rejects(f.run(async () => { throw failure }), e => e === failure)
  assert.equal(f.transactions.length, 3); assert.equal(f.waits.length, 2)
  assert.ok(f.waits[1] >= 50 && f.waits[1] <= 75); assert.equal(f.events.at(-1), 'rollback')
})
test('retry rechecks version and returns business rejection without further retries', async () => {
  const f = fixture(); let calls = 0
  const result = await f.run(async () => {
    if (++calls === 1) throw error('ER_LOCK_DEADLOCK')
    return { ok: false, code: 'BILL_VERSION_CONFLICT' }
  })
  assert.equal(result.code, 'BILL_VERSION_CONFLICT'); assert.equal(calls, 2)
  assert.deepEqual(f.durable, [])
})
test('nonretryable errors and malformed Result roll back without retries', async () => {
  for (const failure of [error('ER_DUP_ENTRY'), error('ECONNRESET'), Error('deadlock text only')]) {
    const f = fixture(); await assert.rejects(f.run(async () => { throw failure }), e => e === failure)
    assert.deepEqual(f.events, ['begin', 'rollback'])
  }
  const f = fixture(); await assert.rejects(f.run(async () => undefined), TypeError)
  assert.deepEqual(f.events, ['begin', 'rollback']); assert.equal(isRetryableLockError(null), false)
})
test('rollback failure never retries and preserves both errors', async () => {
  const rollbackError = Error('connection failed'); const failure = error('ER_LOCK_WAIT_TIMEOUT')
  const f = fixture({ rollbackError })
  await assert.rejects(f.run(async () => { throw failure }), e => e instanceof TransactionOutcomeError && e.phase === 'rollback' && e.cause === failure && e.rollbackError === rollbackError)
  assert.deepEqual(f.events, ['begin', 'rollback'])
})
test('unknown commit result and transaction acquisition failure never retry', async () => {
  const failure = error('ER_LOCK_DEADLOCK'); const f = fixture({ commitError: failure })
  await assert.rejects(f.run(async () => ({ ok: true })), e => e instanceof TransactionOutcomeError && e.phase === 'commit' && e.cause === failure)
  assert.deepEqual(f.events, ['begin', 'commit'])
  const begin = fixture({ beginError: failure }); await assert.rejects(begin.run(async () => assert.fail()), e => e === failure)
  assert.deepEqual(begin.events, ['begin'])
})
test('existing request UUID, digest serialization and version boundary stay compatible', () => {
  const key = '12345678-1234-4123-8123-123456789abc'
  assert.equal(isRequestKey(key), true); assert.equal(isRequestKey(key.toUpperCase()), false); assert.equal(isRequestKey(key + '\n'), false)
  const parts = [1, '2026-11', 500, '2026-11-26', '', [{ id: 2, version: 0 }]]
  assert.equal(digestOrderedRequest(parts), createHash('sha256').update(JSON.stringify(parts)).digest('hex'))
  assert.notEqual(digestOrderedRequest(parts), digestOrderedRequest([...parts, 'x']))
  assert.equal(isWritableVersion(2147483646, 2147483647), true); assert.equal(isWritableVersion(2147483647, 2147483647), false)
  assert.equal(isWritableVersion('1', 2147483647), false); assert.equal(isWritableVersion(-1, 2147483647), false)
})
