// Read-only regression for the isolated local MySQL prepared-statement path.
const assert = require('node:assert/strict')
const { runHealthCheck, stage: logStage } = require('./health-check-runner')
const { loadLocalEnvironment } = require('./local-env')
const { getDatabaseConfig, getMysqlCompatibilityFlags } = require('../config/runtime')
const root = require('node:path').resolve(__dirname, '..')
const database = 'cram_school_test'
const account = 'cram_school_test@localhost'

function assertEnvironment(env) {
  assert.equal(env.NODE_ENV, 'test')
  assert.equal(env.CRAMSCHOOL_ENV, 'test')
  assert.equal(env.DB_NAME, database)
  assert.equal(env.DB_USER, database)
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(env.DB_HOST), 'Local database required')
}

function assertIdentity(row) {
  assert.equal(row?.dbName, database)
  assert.equal(row?.accountName, account)
}

async function check() {
  let stage = 'environment'
  const enter = name => { stage = name; logStage('check-prepared', name) }
  enter(stage)
  try {
    assertEnvironment(process.env)
    const config = getDatabaseConfig()
    const flags = getMysqlCompatibilityFlags()
    assert.ok(flags.includes('-CLIENT_QUERY_ATTRIBUTES'))
    assert.ok(config.dialectOptions.flags.includes('-CLIENT_QUERY_ATTRIBUTES'))
    assert.ok(config.dialectOptions.flags.includes('-FOUND_ROWS'))
    console.log('PASS: compatibility policy')
    enter('mysql2 connection')
    const mysql = require('mysql2/promise')
    const db = await mysql.createConnection({
      host: config.host, port: config.port, database: config.database,
      user: config.username, password: config.password, timezone: config.timezone,
      flags, connectTimeout: 5000
    })
    try {
      enter('mysql2 identity')
      const [[identity]] = await db.query('SELECT DATABASE() AS dbName, CURRENT_USER() AS accountName')
      assertIdentity(identity)
      console.log('PASS: isolated mysql2 identity')
      enter('mysql2 text query')
      const [[text]] = await db.query('SELECT 1 AS value')
      assert.equal(text.value, 1)
      console.log('PASS: text query')
      enter('mysql2 execute without parameters')
      const [[plain]] = await db.execute('SELECT 1 AS value')
      assert.equal(plain.value, 1)
      console.log('PASS: execute without parameters')
      enter('mysql2 execute with parameters and reuse')
      for (const value of [17, 29]) {
        const [[row]] = await db.execute('SELECT ? AS value', [value])
        assert.equal(row.value, value)
      }
      console.log('PASS: execute with parameters and statement reuse')
      enter('mysql2 read-only transaction')
      await db.query('START TRANSACTION READ ONLY')
      try {
        const [[row]] = await db.execute('SELECT ? AS value', [43])
        assert.equal(row.value, 43)
      } finally {
        await db.rollback()
      }
      console.log('PASS: execute in read-only transaction')
    } finally {
      await db.end()
    }
    enter('Sequelize connection and bind parameters')
    const { Sequelize, QueryTypes } = require('sequelize')
    const sequelize = new Sequelize(config.database, config.username, config.password, config)
    try {
      await sequelize.transaction(async transaction => {
        const options = { transaction, type: QueryTypes.SELECT }
        const [identity] = await sequelize.query('SELECT DATABASE() AS dbName, CURRENT_USER() AS accountName', options)
        assertIdentity(identity)
        for (const value of [53, 71]) {
          const [row] = await sequelize.query('SELECT $value AS value', { ...options, bind: { value } })
          assert.equal(row.value, value)
        }
      })
      console.log('PASS: Sequelize identity and bind parameters')
    } finally {
      await sequelize.close()
    }
    console.log('SUCCESS: prepared statement regression')
  } catch (error) {
    // Driver messages can contain connection settings. Never print them.
    console.error('FAIL: ' + stage + (error.code && /^[A-Z0-9_]+$/.test(error.code) ? ' (' + error.code + ')' : ''))
    process.exitCode = 1
  }
}

function main() {
  if (process.argv.length === 3 && process.argv[2] === '--child') return check()
  if (process.argv.length !== 2) throw Error('Unexpected arguments')
  const env = loadLocalEnvironment('test', root)
  assertEnvironment(env)
  process.exitCode = runHealthCheck('check-prepared', [__filename, '--child'], { cwd: root, env })
}

try { main() } catch {
  console.error('FAIL: isolated test environment required')
  process.exitCode = 1
}
