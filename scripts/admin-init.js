const { createHash } = require('node:crypto')
const { getDatabaseConfig, getMysqlCompatibilityFlags } = require('../config/runtime')
const { validateBootstrapPassword, validateAdminIdentity } = require('../utils/bootstrapPolicy')

async function initializeAdministrator({ connection, database, name, email, password, hashPassword }) {
  const identity = validateAdminIdentity({ name, email })
  validateBootstrapPassword(password)
  // 同一 DB 上的初始化 CLI 共用 named lock；同一連線持有至 commit 完成。
  const lock = 'school-admin:' + createHash('sha256').update(database).digest('hex').slice(0, 48)
  let locked = false
  let inTransaction = false
  try {
    const [[result]] = await connection.execute('SELECT GET_LOCK(?, 10) AS acquired', [lock])
    if (result.acquired !== 1) throw Error('ADMIN_INIT_LOCK_UNAVAILABLE')
    locked = true
    await connection.beginTransaction()
    inTransaction = true
    const [admins] = await connection.execute('SELECT id FROM Users WHERE isAdmin = 1 LIMIT 1 FOR UPDATE')
    if (admins.length) {
      await connection.commit()
      inTransaction = false
      return 'ALREADY_INITIALIZED'
    }
    const [users] = await connection.execute('SELECT id FROM Users WHERE email = ? LIMIT 1 FOR UPDATE', [identity.email])
    if (users.length) throw Error('EMAIL_ALREADY_EXISTS')
    const hash = await hashPassword(password)
    const now = new Date()
    await connection.execute('INSERT INTO Users (name, email, password, isAdmin, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)', [identity.name, identity.email, hash, now, now])
    await connection.commit()
    inTransaction = false
    return 'CREATED'
  } finally {
    try {
      if (inTransaction) await connection.rollback()
    } finally {
      if (locked) await connection.execute('SELECT RELEASE_LOCK(?)', [lock])
    }
  }
}

async function readPassword(input) {
  if (input.isTTY) throw Error('USE_HIDDEN_PASSWORD_PIPE')
  const chunks = []
  let size = 0
  for await (const chunk of input) {
    const bytes = Buffer.from(chunk)
    size += bytes.length
    if (size > 256) throw Error('INVALID_BOOTSTRAP_PASSWORD')
    chunks.push(bytes)
  }
  // 只移除管線的單一行尾；不可接受多行密碼。
  return validateBootstrapPassword(Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, ''))
}

async function main() {
  const config = getDatabaseConfig()
  if (process.env.CRAMSCHOOL_ADMIN_INIT_DB !== config.database) throw Error('CONFIRM_ADMIN_INIT_DATABASE')
  const identity = validateAdminIdentity({ name: process.env.CRAMSCHOOL_ADMIN_NAME, email: process.env.CRAMSCHOOL_ADMIN_EMAIL })
  const password = await readPassword(process.stdin)
  const mysql = require('mysql2/promise')
  const bcrypt = require('bcryptjs')
  const connection = await mysql.createConnection({ flags: getMysqlCompatibilityFlags(), host: config.host, port: config.port, user: config.username,
    password: config.password, database: config.database, timezone: config.timezone })
  try {
    const result = await initializeAdministrator({ connection, database: config.database, ...identity, password,
      hashPassword: value => bcrypt.hash(value, 10) })
    process.stdout.write(`admin:init ${result}\n`)
  } finally {
    await connection.end()
  }
}

if (require.main === module) {
  main().catch(error => {
    const allowed = ['INVALID_BOOTSTRAP_PASSWORD', 'INVALID_ADMIN_IDENTITY', 'ADMIN_INIT_LOCK_UNAVAILABLE',
      'EMAIL_ALREADY_EXISTS', 'USE_HIDDEN_PASSWORD_PIPE', 'CONFIRM_ADMIN_INIT_DATABASE']
    const code = allowed.includes(error.message) ? error.message : 'INITIALIZATION_FAILED_CHECK_CONFIG_AND_DATABASE'
    // 不輸出 SQL、DB 密碼或使用者密碼。
    process.stderr.write(`admin:init ${code}\n`)
    process.exitCode = 1
  })
}

module.exports = { initializeAdministrator, readPassword }
