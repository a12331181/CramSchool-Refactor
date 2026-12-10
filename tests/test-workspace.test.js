const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const vm = require('node:vm')
const { parseAction, suiteArgs, fixtureUsers, prepareCredentials, startCode } = require('../scripts/test-workspace')
const tag = 'TEST01-v1'
const users = ['ADMIN', 'USER1', 'USER2'].map((key, i) => ({ id: i + 1, name: `${tag}-${key}`, email: `${tag}-${key}`.toLowerCase() + '@example.invalid', isAdmin: i === 0, isActive: true, sessionVersion: 1 }))
const teachers = [1, 2].map(i => ({ UserId: i + 1, name: `${tag}-TEACHER${i}`, status: 1 }))
test('explicit credentials confirmation and strict argument contract', () => {
  assert.equal(parseAction(['start']), 'start')
  assert.equal(parseAction(['suite']), 'suite')
  assert.equal(parseAction(['credentials', '--confirm']), 'credentials')
  for (const args of [[], ['credentials'], ['start', '--confirm'], ['suite', 'extra'], ['production']]) assert.throws(() => parseAction(args), /INVALID_ACTION/)
})
test('suite uses known explicit files, no glob or shell expansion', () => {
  const args = suiteArgs(require('../package.json').scripts['test:student'])
  assert.equal(args[0], '--test')
  for (const name of ['job-runner', 'student-fixture-plan', 'health-check-runner', 'test-workspace']) assert.ok(args.includes(`tests/${name}.test.js`))
  for (const value of ['node --test tests/*.js', 'node --test tests/a.test.js && echo x', 'node --test ../x.test.js']) assert.throws(() => suiteArgs(value), /REQUIRES_REVIEW/)
})
function mockStart(event) {
  const server = new EventEmitter()
  const app = () => {}
  const output = [], errors = [], exits = []
  server.listen = (port, host) => {
    assert.equal(port, 3100)
    assert.equal(host, '127.0.0.1')
    assert.equal(server.listenerCount('error'), 1)
    assert.equal(server.listenerCount('listening'), 1)
    assert.deepEqual(output, [])
    if (event === 'error') server.emit('error', { code: 'EADDRINUSE' })
    else server.emit('listening')
  }
  vm.runInNewContext(startCode, {
    require(name) {
      if (name === './app') return app
      assert.equal(name, 'node:http')
      return { createServer(handler) { assert.equal(handler, app); return server } }
    },
    console: { log: message => output.push(message), error: message => errors.push(message) },
    process: { env: { DB_NAME: 'cram_school_test' }, exit: code => exits.push(code) }
  })
  return { output, errors, exits }
}
test('app child listens only on test loopback port and logs after listening', () => {
  assert.deepEqual(mockStart('listening'), {
    output: ['TEST APP: http://127.0.0.1:3100/signin', 'DATABASE: cram_school_test'],
    errors: [], exits: []
  })
})
test('occupied port exits with error and never logs startup success', () => {
  assert.deepEqual(mockStart('error'), {
    output: [], errors: ['TEST APP: EADDRINUSE'], exits: [1]
  })
})
test('fixture role, exact account count, active status, version and teacher linkage are required', () => {
  assert.deepEqual(fixtureUsers(users, teachers, tag), users)
  assert.throws(() => fixtureUsers([...users, { id: 4 }], teachers, tag), /COUNT_MISMATCH/)
  for (const changes of [{ isAdmin: true }, { isActive: false }, { sessionVersion: 2147483647 }, { email: 'other@example.invalid' }]) {
    const modified = users.map((u, i) => i === 1 ? { ...u, ...changes } : u)
    assert.throws(() => fixtureUsers(modified, teachers, tag), /ACCOUNT_MISMATCH/)
  }
  assert.throws(() => fixtureUsers(users, teachers.map(t => ({ ...t, UserId: 1 })), tag), /ADMIN_MISMATCH/)
})
function mockDb({ rows = users, failAt = 0 } = {}) {
  const calls = []; let writes = 0
  return { calls, async query({ sql, timeout }, values) {
    assert.equal(timeout, 5000); calls.push({ sql, values })
    if (sql.startsWith('SELECT id FROM AccountWrites')) return [[{ id: 1 }]]
    if (sql.includes('FROM Users')) return [rows]
    if (sql.includes('FROM Teachers')) return [teachers]
    if (sql.startsWith('UPDATE')) return [{ affectedRows: ++writes === failAt ? 0 : 1 }]
    return [{}]
  } }
}
const credential = async () => ({ password: 'not-a-real-password', hash: 'mock-hash' })
test('credential update locks, validates all rows, increments versions and returns only after commit', async () => {
  const db = mockDb()
  const output = await prepareCredentials(db, tag, credential)
  assert.equal(output.length, 3)
  assert.equal(db.calls[0].sql, 'START TRANSACTION')
  assert.equal(db.calls.at(-1).sql, 'COMMIT')
  const updates = db.calls.filter(c => c.sql.startsWith('UPDATE'))
  assert.equal(updates.length, 3)
  assert.deepEqual(updates.map(c => c.values), users.map(u => ['mock-hash', u.id, u.sessionVersion]))
  assert.ok(updates.every(c => c.sql.includes('sessionVersion = sessionVersion + 1')))
})
test('unexpected users block every write and failed updates attempt rollback', async () => {
  const invalid = mockDb({ rows: [...users, { id: 4 }] })
  await assert.rejects(prepareCredentials(invalid, tag, credential), /COUNT_MISMATCH/)
  assert.ok(!invalid.calls.some(c => c.sql.startsWith('UPDATE')))
  assert.equal(invalid.calls.at(-1).sql, 'ROLLBACK')
  const failed = mockDb({ failAt: 2 })
  await assert.rejects(prepareCredentials(failed, tag, credential), /UPDATE_FAILED/)
  assert.equal(failed.calls.at(-1).sql, 'ROLLBACK')
  assert.ok(!failed.calls.some(c => c.sql === 'COMMIT'))
})
