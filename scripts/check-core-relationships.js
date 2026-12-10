const { stage: logStage, failure } = require('./health-check-runner')
const { getDatabaseConfig, getMysqlCompatibilityFlags } = require('../config/runtime')
const { inspectCoreRelationships } = require('../database/migrationHelpers/coreRelationships')

let currentStage = 'environment'
function enter(name) { currentStage = name; logStage('check-core', name) }
async function main() {
  enter('environment')
  const config = getDatabaseConfig()
  const mysql = require('mysql2/promise')
  enter('connection')
  const db = await mysql.createConnection({ flags: getMysqlCompatibilityFlags(), host: config.host, port: config.port, database: config.database,
    user: config.username, password: config.password, timezone: config.timezone, connectTimeout: 5000 })
  try {
    // 本工具只執行 SELECT，異常僅列出最多 10 筆 ID/關聯 ID，不更改資料。
    enter('schema and relationship inspection')
    const report = await inspectCoreRelationships(db)
    process.stdout.write(JSON.stringify(report, null, 2) + '\n')
    if (report.issues.length) {
      logStage('check-core', 'validation issues')
      process.exitCode = 1
    }
  } finally {
    logStage('check-core', 'connection cleanup')
    await db.end()
  }
}
if (require.main === module) main().catch(error => {
  failure('check-core', currentStage, error)
  process.exitCode = 1
})
