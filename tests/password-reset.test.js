const test = require('node:test')
const assert = require('node:assert/strict')
const { createPasswordResetService } = require('../services/passwordResetService')
const { hashToken, generateToken, tokenStatus, validNewPassword, RESET_MINUTES } = require('../utils/accountTokens')
const { matchesSessionIdentity } = require('../utils/accountLifecycle')
const migration = require('../migrations/20261126010200-add-invitation-and-password-reset-controls')

const password = 'Sample! only 93'
const started = Date.parse('2026-11-26T08:00:00Z')
function fixture({ failAudit = false } = {}) {
  let time = started
  const rows = new Map()
  const users = [{ id: 1, isAdmin: true, isActive: true, sessionVersion: 1, password: 'old-admin' },
    { id: 2, isAdmin: false, isActive: true, sessionVersion: 4, password: 'old-teacher' },
    { id: 3, isAdmin: false, isActive: false, sessionVersion: 1, password: 'old-disabled' }]
  const calls = [], audits = []
  const tx = { LOCK: { UPDATE: 'update' } }
  const wrap = row => row ? { ...row, async update(changes, opts) { assert.equal(opts.transaction, tx); Object.assign(row, changes); Object.assign(this, changes); calls.push('update') } } : null
  const service = createPasswordResetService({ now: () => time, hashPassword: async value => { assert.equal(value, password); calls.push('hash'); return 'test-hash' },
    Transaction: { ISOLATION_LEVELS: { READ_COMMITTED: 'rc' } },
    sequelize: { async query(sql, opts) { assert.match(sql, /AccountWrites.*FOR UPDATE/); assert.equal(opts.transaction, tx); calls.push('lock'); return [[{ id: 1 }]] },
      async transaction(options, callback) {
        const previous = structuredClone(users), resets = structuredClone(rows)
        try { return await callback(tx) } catch (error) { users.forEach((u, i) => Object.assign(u, previous[i])); rows.clear(); for (const [k, v] of resets) rows.set(k, v); throw error }
      } },
    User: { async findByPk(id, opts) { if (opts.transaction) assert.equal(opts.lock, 'update'); return wrap(users.find(u => u.id === id)) } },
    PasswordResetToken: { async upsert(row, opts) { assert.equal(opts.transaction, tx); rows.set(row.UserId, { ...row }) },
      async findByPk(id, opts) { assert.equal(opts.lock, 'update'); return wrap(rows.get(id)) },
      async findOne({ where }) { return wrap([...rows.values()].find(row => row.tokenHash === where.tokenHash)) } },
    AuditLog: { async create(entry, opts) { assert.equal(opts.transaction, tx); assert.ok(!JSON.stringify(entry).includes(password)); assert.ok(!JSON.stringify(entry).includes('test-hash')); if (failAudit && entry.action === 'password_reset') throw Error('audit failure'); audits.push(entry) } }
  })
  return { service, users, rows, calls, audits, setTime: value => { time = value } }
}
const issue = service => service.issue({ actorId: 1, userId: 2, reason: 'test reset' })

test('bearer token format, status, expiration and password boundaries', () => {
  const { token, tokenHash } = generateToken(); assert.equal(hashToken(token), tokenHash); assert.notEqual(token, tokenHash)
  assert.equal(hashToken(token + '\n'), null); assert.equal(hashToken([]), null)
  const row = { expiresAt: new Date(started + 1) }
  assert.equal(tokenStatus(row, started), 'active'); assert.equal(tokenStatus(row, started + 1), 'expired')
  assert.equal(tokenStatus({ ...row, usedAt: new Date(started) }, started), 'used')
  assert.equal(tokenStatus({ ...row, revokedAt: new Date(started) }, started), 'revoked')
  for (const invalid of ['short', 'password12345', '密'.repeat(25), undefined, 'Sample! only 93\n']) assert.equal(validNewPassword(invalid), false)
  assert.equal(validNewPassword(password), true)
})
test('only effective admins issue resets to enabled accounts with reason', async () => {
  const f = fixture()
  assert.equal((await f.service.issue({ actorId: 2, userId: 1, reason: 'test' })).code, 'FORBIDDEN')
  assert.equal((await f.service.issue({ actorId: 1, userId: 3, reason: 'test' })).code, 'ACCOUNT_DISABLED')
  assert.equal((await f.service.issue({ actorId: 1, userId: 2, reason: ' ' })).code, 'REASON_REQUIRED')
  assert.equal(f.rows.size, 0)
})
test('only hash persists; reissued or revoked tokens cannot be used', async () => {
  const f = fixture(); const first = await issue(f.service); const second = await issue(f.service)
  assert.notEqual(first.token, second.token); assert.equal(f.rows.get(2).tokenHash, hashToken(second.token)); assert.ok(!JSON.stringify(f.rows.get(2)).includes(second.token))
  assert.equal(await f.service.findActive(first.token), null)
  assert.deepEqual(await f.service.findActive(second.token), { userId: 2 })
  assert.equal((await f.service.revoke({ actorId: 1, userId: 2, reason: 'test revoke' })).ok, true)
  assert.equal(await f.service.findActive(second.token), null)
})
test('expiry and changed account version fail closed', async () => {
  const f = fixture(); const result = await issue(f.service)
  f.setTime(started + RESET_MINUTES * 60000)
  assert.equal(await f.service.findActive(result.token), null)
  const again = await issue(f.service); f.users[1].sessionVersion++
  assert.equal(await f.service.findActive(again.token), null)
  const fresh = await issue(f.service); f.users[1].isActive = false
  assert.equal(await f.service.findActive(fresh.token), null)
})
test('reset consumes token once and invalidates the old session version atomically', async () => {
  const f = fixture(); const result = await issue(f.service)
  assert.equal((await f.service.consume({ token: result.token, password: 'short' })).code, 'WEAK_PASSWORD')
  assert.equal((await f.service.consume({ token: result.token, password })).ok, true)
  assert.equal(f.users[1].password, 'test-hash'); assert.equal(f.users[1].sessionVersion, 5)
  assert.equal(matchesSessionIdentity(f.users[1], { id: 2, version: 4 }), false)
  assert.equal((await f.service.consume({ token: result.token, password })).code, 'RESET_UNAVAILABLE')
  assert.deepEqual(f.audits.at(-1).after, { sessionVersion: 5 })
})
test('failed audit rolls back password and token consumption in simulation', async () => {
  const f = fixture({ failAudit: true }); const result = await issue(f.service)
  await assert.rejects(f.service.consume({ token: result.token, password }), /audit failure/)
  assert.equal(f.users[1].password, 'old-teacher'); assert.equal(f.users[1].sessionVersion, 4)
  assert.deepEqual(await f.service.findActive(result.token), { userId: 2 })
})
test('migration refuses rollback that could re-enable revoked invitations', async () => {
  const q = { sequelize: { async query(sql) { return [sql.includes('TeacherInvitations') ? [{ email: 'test@example.invalid' }] : []] } } }
  await assert.rejects(migration.down(q), /前向修復/)
})
