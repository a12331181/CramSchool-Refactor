'use strict'

const { inspectCoreRelationships, alterStatements } = require('../database/migrationHelpers/coreRelationships')

module.exports = {
  async up(queryInterface) {
    const db = queryInterface.sequelize
    // 必須停寫、備份、先執行 db:check-core，並核對 MySQL 版本及異常；DDL 非原子。
    const before = await inspectCoreRelationships(db)
    if (before.issues.length) throw Error('核心關聯前置檢查失敗，未執行 DDL：' + JSON.stringify(before.issues))
    for (const statement of alterStatements(before.additions)) await db.query(statement)
    const after = await inspectCoreRelationships(db)
    if (after.issues.length || after.additions.length) throw Error('核心關聯執行後驗證未通過；可能已有部分 DDL，停寫並核對 Schema，禁止盲目重跑。')
  },
  async down() {
    // 授權已依賴教師唯一關聯，且 FK 保護歷史；不得以 undo 任意削弱約束。
    throw Error('核心關聯保護不可直接 undo；請採前向修復或停機後經驗證的整庫備份還原。')
  }
}
