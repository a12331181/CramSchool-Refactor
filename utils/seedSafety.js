const { getEnvironment } = require('../config/runtime')
const { validateBootstrapPassword } = require('./bootstrapPolicy')

const SEED_TABLES = new Set(['Users', 'Students', 'Teachers', 'ExtraFees'])
const SEED_EMAILS = Object.freeze(['admin@example.com', 'guest1@example.com', 'guest2@example.com'])

function assertSeedAllowed(env = process.env) {
  const environment = getEnvironment(env)
  if (environment === 'production' || env.CRAMSCHOOL_ALLOW_DISPOSABLE_SEED !== '1' ||
      !env.DB_NAME || env.CRAMSCHOOL_SEED_DB !== env.DB_NAME) throw Error('Seeder requires an explicitly confirmed disposable development/test DB.')
}

async function withEmptySeedTable(queryInterface, table, callback) {
  assertSeedAllowed()
  if (!SEED_TABLES.has(table)) throw Error('Unsupported seed table.')
  const db = queryInterface.sequelize
  return db.transaction(async transaction => {
    const options = { type: 'SELECT', transaction }
    const [database] = await db.query('SELECT DATABASE() AS dbName', options)
    if (database?.dbName !== process.env.CRAMSCHOOL_SEED_DB) throw Error('Seed DB does not match confirmation.')
    const rows = await db.query(`SELECT id FROM ${table} LIMIT 1 FOR UPDATE`, options)
    if (rows.length) throw Error('Seed target table must be empty; existing rows are not seed-owned.')
    return callback(transaction)
  })
}

function getSeedPassword(env = process.env) {
  assertSeedAllowed(env)
  return validateBootstrapPassword(env.CRAMSCHOOL_SEED_PASSWORD)
}

function refuseSeedUndo() {
  // 歷史 seed 沒有可靠 ownership；禁止以整表刪除或名稱猜測資料歸屬。
  throw Error('Unsafe seed undo disabled. Restore a disposable DB backup or create a fresh disposable DB instead.')
}

module.exports = { assertSeedAllowed, withEmptySeedTable, getSeedPassword, refuseSeedUndo, SEED_EMAILS }
