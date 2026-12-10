const { getDatabaseConfig, getMysqlCompatibilityFlags } = require('../config/runtime')
const { inspectCoreRelationships } = require('../database/migrationHelpers/coreRelationships')

async function main() {
  const config = getDatabaseConfig()
  const mysql = require('mysql2/promise')
  const db = await mysql.createConnection({ flags: getMysqlCompatibilityFlags(), host: config.host, port: config.port, database: config.database,
    user: config.username, password: config.password, timezone: config.timezone })
  try {
    // 本工具只執行 SELECT，異常僅列出最多 10 筆 ID/關聯 ID，不更改資料。
    const report = await inspectCoreRelationships(db)
    process.stdout.write(JSON.stringify(report, null, 2) + '\n')
    if (report.issues.length) process.exitCode = 1
  } finally {
    await db.end()
  }
}
if (require.main === module) main().catch(() => {
  process.stderr.write('db:check-core 無法完成，請確認環境設定、MySQL 版本、連線及 information_schema 查詢權限。\n')
  process.exitCode = 1
})
