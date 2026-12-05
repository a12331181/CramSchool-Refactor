const test = require('node:test')
const assert = require('node:assert/strict')
const migration = require('../migrations/20261205010000-add-student-notes-and-version')

test('student profile migration adds nullable notes and initialized unsigned version together', async () => {
  const sql = []
  await migration.up({ sequelize: { query: async text => sql.push(text) } })
  assert.equal(sql.length, 1)
  assert.match(sql[0], /ALTER TABLE Students/)
  assert.match(sql[0], /ADD COLUMN teachingNote TEXT NULL/)
  assert.match(sql[0], /ADD COLUMN administrativeNote TEXT NULL/)
  assert.match(sql[0], /ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 0/)
})
test('student profile migration down removes only its three columns', async () => {
  const sql = []
  await migration.down({ sequelize: { query: async text => sql.push(text) } })
  assert.equal(sql.length, 1)
  assert.deepEqual([...sql[0].matchAll(/DROP COLUMN (\w+)/g)].map(m => m[1]), ['teachingNote', 'administrativeNote', 'version'])
})
