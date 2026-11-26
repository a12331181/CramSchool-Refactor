const test = require('node:test')
const assert = require('node:assert/strict')
const { createSessionLeaseService } = require('../services/sessionLeaseService')
const { IDLE_MS, ABSOLUTE_MS, isCurrentLease } = require('../utils/sessionLeasePolicy')

const leaseId = 'f29bf214-8db6-4eab-b56f-617eb07dca22'
const user = { id: 7, sessionVersion: 3, isActive: true }
const started = Date.parse('2026-11-26T06:00:00Z')
function fixture() {
  let time = started
  const rows = new Map()
  const calls = []
  const tx = { LOCK: { UPDATE: 'update' } }
  const service = createSessionLeaseService({ now: () => time, newId: () => leaseId,
    Transaction: { ISOLATION_LEVELS: { READ_COMMITTED: 'rc' } },
    sequelize: { async query(sql, options) { assert.match(sql, /LIMIT 100/); assert.equal(options.replacements.idle.getTime(), time - IDLE_MS); calls.push('cleanup') },
      async transaction(options, callback) { assert.equal(options.isolationLevel, 'rc'); calls.push('begin'); return callback(tx) } },
    SessionLease: { async create(row) { rows.set(row.id, { ...row, async update(values, opts) { assert.equal(opts.transaction, tx); Object.assign(this, values); calls.push('touch') } }); calls.push('create') },
      async findByPk(id, opts) { assert.equal(opts.lock, 'update'); assert.equal(opts.transaction, tx); return rows.get(id) },
      async destroy({ where }) { const row = rows.get(where.id); if (row && row.UserId === where.UserId && row.sessionVersion === where.sessionVersion) rows.delete(where.id); calls.push('revoke') } }
  })
  return { service, rows, calls, setTime: value => { time = value } }
}
test('new identity binds account version to a server-side lease', async () => {
  const f = fixture(); const identity = await f.service.create(user)
  assert.deepEqual(identity, { id: 7, version: 3, leaseId })
  assert.deepEqual(f.calls, ['cleanup', 'create'])
  await assert.rejects(f.service.create({ ...user, isActive: false }))
  assert.equal(await f.service.touch({ id: 7, version: 3 }), false)
})
test('idle deadline is exclusive; valid activity extends deadline', async () => {
  const f = fixture(); const identity = await f.service.create(user)
  f.setTime(started + IDLE_MS - 1)
  assert.equal(await f.service.touch(identity), true)
  assert.equal(f.rows.get(leaseId).lastSeenAt.getTime(), started + IDLE_MS - 1)
  f.setTime(started + 2 * IDLE_MS - 1)
  assert.equal(await f.service.touch(identity), false)
})
test('absolute deadline applies even with continuous activity', async () => {
  const f = fixture(); const identity = await f.service.create(user)
  for (let elapsed = IDLE_MS / 2; elapsed < ABSOLUTE_MS; elapsed += IDLE_MS / 2) {
    f.setTime(started + elapsed); assert.equal(await f.service.touch(identity), true)
  }
  f.setTime(started + ABSOLUTE_MS); assert.equal(await f.service.touch(identity), false)
})
test('logout revocation cannot be recreated by a stale serialized identity', async () => {
  const f = fixture(); const identity = await f.service.create(user)
  await f.service.revoke(identity)
  assert.equal(await f.service.touch(identity), false)
  assert.equal(f.rows.size, 0)
})
test('wrong account, version, malformed id and clock regression fail closed', async () => {
  const f = fixture(); const identity = await f.service.create(user)
  for (const bad of [{ ...identity, id: 9 }, { ...identity, version: 4 }, { ...identity, leaseId: 'invalid' }, 7]) assert.equal(await f.service.touch(bad), false)
  f.setTime(started - 1); assert.equal(await f.service.touch(identity), false)
  assert.equal(isCurrentLease({ ...f.rows.get(leaseId), lastSeenAt: 'not a date' }, identity, started), false)
})
