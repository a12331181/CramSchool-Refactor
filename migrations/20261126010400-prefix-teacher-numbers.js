'use strict'
const { inspectTeacherNumbers } = require('../database/migrationHelpers/teacherNumbers')
const { lockAccountWrites } = require('../services/accountLifecycleService')
const { isTeacherNumber } = require('../utils/teacherNumber')

module.exports = {
  async up(queryInterface) {
    const db = queryInterface.sequelize
    // 停止 App/Worker 等所有寫入並先備份；DDL 隱含提交，不可依賴 rollback 復原欄寬。
    const before = await inspectTeacherNumbers(db)
    if (before.issues.length) throw Error('教師編號前置檢查失敗，未執行 DDL：' + JSON.stringify(before.issues.slice(0, 20)))
    if (before.width === 10) {
      const { charset, collation } = before.column
      await db.query(`ALTER TABLE Users MODIFY COLUMN userNo CHAR(11) CHARACTER SET ${charset} COLLATE ${collation} NULL DEFAULT NULL`)
    }
    // 若上次只有欄寬 DDL 成功，可在停寫狀態重新執行；先重查格式及衝突。
    await db.transaction(async transaction => {
      await lockAccountWrites(db, transaction)
      const current = await inspectTeacherNumbers(db, transaction)
      if (current.width !== 11 || current.issues.length || current.expected.size !== before.expected.size || [...before.expected].some(([id, no]) => current.expected.get(id) !== no)) throw Error('教師編號資料在轉換前已變更，請停寫核對。')
      await db.query("UPDATE Users SET userNo = CONCAT('T', userNo) WHERE CHAR_LENGTH(userNo) = 10", { transaction })
      const after = await inspectTeacherNumbers(db, transaction)
      if (after.issues.length || after.rows.length !== current.expected.size || after.rows.some(r => !isTeacherNumber(r.userNo) || current.expected.get(r.id) !== r.userNo)) throw Error('教師編號轉換後驗證失敗，DML 回滾；欄寬 DDL 可能已提交。')
    })
  },
  async down() {
    throw Error('教師編號不可直接 undo；請停寫並採前向修復或經驗證的整庫備份還原。')
  }
}
