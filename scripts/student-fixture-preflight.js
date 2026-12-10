'use strict'

// Migrations create exactly one row (id = 1) in each write-lock table.
// Never infer exceptions from a table's name or from another source file.
async function ensureEmpty(sequelize, transaction) {
  const [tables] = await sequelize.query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'", { transaction })
  const allowed = new Set(['sequelizemeta','referencenumbercounters','usernocounters','courseprefixes','teacherleavetypes','payrollpaydaypolicies'])
  const pendingLocks = new Set(['accountwrites','schedulewrites'])
  for (const row of tables) {
    const table = Object.values(row)[0]
    if (typeof table !== 'string' || !/^[a-zA-Z0-9_]+$/.test(table)) throw new Error('UNEXPECTED_TABLE_NAME')
    const name = table.toLowerCase()
    if (allowed.has(name)) continue
    if (pendingLocks.has(name)) {
      const [rows] = await sequelize.query(`SELECT id FROM \`${table}\` LIMIT 2`, { transaction })
      if (rows.length !== 1 || (rows[0].id !== 1 && rows[0].id !== '1')) {
        throw new Error(`UNEXPECTED_LOCK_ROWS:${table}`)
      }
      pendingLocks.delete(name)
      continue
    }
    const [rows] = await sequelize.query(`SELECT 1 AS present FROM \`${table}\` LIMIT 1`, { transaction })
    if (rows.length) throw new Error(`NONEMPTY_TABLE:${table}`)
  }
  if (pendingLocks.size) throw new Error(`MISSING_LOCK_TABLE:${[...pendingLocks].join(':')}`)
}

module.exports = { ensureEmpty }
