const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
function fixture(room = { id: 1, name: 'AA', isActive: true, version: 0, hasBeenUsed: false }, count = 0) {
  const calls = []
  const tx = { LOCK: { UPDATE: 'UPDATE' } }
  room.update = async (v, o) => { assert.equal(o.transaction, tx); calls.push(v) }
  room.destroy = async o => { assert.equal(o.transaction, tx); calls.push('destroy') }
  const models = { sequelize: { query: async () => { calls.push('lock'); return [[{ id: 1 }]] } }, Classroom: { findByPk: async () => room, create: async v => { calls.push(v); return { id: 1 } } }, Calendar: { count: async () => count }, AuditLog: { create: async v => calls.push(v) } }
  const file = require.resolve('../services/classroomService'); delete require.cache[file]
  const original = Module._load
  Module._load = function (name, parent, ...args) {
    if (parent?.filename === file) {
      if (name === '../models') return models
      if (name === 'sequelize') return { Op: { gt: Symbol('gt') }, UniqueConstraintError: class extends Error {} }
      if (name === '../utils/writeTransaction') return { runWriteTransaction: (s, o, fn) => fn(tx) }
    }
    return original.call(this, name, parent, ...args)
  }
  let service; try { service = require(file) } finally { Module._load = original; delete require.cache[file] }
  return { calls, service, change: args => service.changeRoom({ id: 1, version: 0, actorId: 2, action: 'rename', name: 'BB', ...args }) }
}
test('new room name requires exactly two uppercase ASCII letters', async () => {
  const f = fixture(); for (const name of ['aA', 'ABC', 'A1', ' AA', 'AA\n', 'ＡＡ']) assert.equal((await f.service.createRoom(name, 2)).ok, false)
  assert.equal(f.calls.length, 0); assert.equal((await f.service.createRoom('AB', 2)).ok, true); assert.equal(f.calls[0], 'lock'); assert.equal(f.calls[1].hasBeenUsed, false)
})
test('unused room rename uses version and audit in schedule lock', async () => {
  const f = fixture(); assert.equal((await f.change()).ok, true); assert.equal(f.calls[0], 'lock'); assert.equal(f.calls[1].name, 'BB'); assert.equal(f.calls[1].version, 1); assert.equal(f.calls[2].action, 'rename')
})
test('used or referenced room cannot rename, even after move', async () => {
  for (const f of [fixture({ id: 1, name: 'AA', isActive: true, version: 0, hasBeenUsed: true }), fixture(undefined, 1)]) { assert.equal((await f.change()).code, 'ROOM_USED'); assert.deepEqual(f.calls, ['lock']) }
})
test('room with unfinished scheduled session cannot disable', async () => { const f = fixture(undefined, 1); assert.equal((await f.change({ action: 'disable' })).code, 'ROOM_HAS_FUTURE_SESSIONS'); assert.deepEqual(f.calls, ['lock']) })
test('stale room version cannot change and disable preserves historical name', async () => { const f = fixture(); assert.equal((await f.change({ version: 1 })).code, 'ROOM_CHANGED'); assert.equal((await f.change({ action: 'disable' })).ok, true); assert.equal(f.calls[2].isActive, false); assert.equal(f.calls[2].name, 'AA') })

test('only provably unused room can be deleted', async () => { const f = fixture(); assert.equal((await f.change({ action: 'delete' })).ok, true); assert.equal(f.calls[1].action, 'delete'); assert.equal(f.calls[2], 'destroy'); const used = fixture(undefined, 1); assert.equal((await used.change({ action: 'delete' })).code, 'ROOM_USED'); assert.deepEqual(used.calls, ['lock']) })
