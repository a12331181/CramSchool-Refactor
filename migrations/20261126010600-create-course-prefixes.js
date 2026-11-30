'use strict'
const { planCoursePrefixes } = require('../database/migrationHelpers/coursePrefixes')
module.exports = {
  async up(q, S) {
    const db = q.sequelize
    const read = async transaction => planCoursePrefixes(
      await db.query('SELECT courseNo FROM Courses', { type: S.QueryTypes.SELECT, transaction }),
      await db.query("SELECT scope, lastNumber FROM ReferenceNumberCounters WHERE scope LIKE 'course:%'", { type: S.QueryTypes.SELECT, transaction })
    )
    await read() // 在 DDL 前先拒絕無法確認的歷史編號。
    const tables = await q.showAllTables()
    if (!tables.includes('CoursePrefixes')) await q.createTable('CoursePrefixes', {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      code: { type: S.CHAR(2), unique: true, allowNull: false },
      name: { type: S.STRING(80), allowNull: true },
      isActive: { type: S.BOOLEAN, allowNull: false, defaultValue: true },
      version: { type: S.INTEGER, allowNull: false, defaultValue: 0 }
    }, { engine: 'InnoDB' })
    await db.transaction(async transaction => {
      for (const { code, lastNumber } of await read(transaction)) {
        await db.query('INSERT INTO CoursePrefixes (code, isActive, version) VALUES (:code, 1, 0) ON DUPLICATE KEY UPDATE code = code', { transaction, replacements: { code } })
        await db.query('INSERT INTO ReferenceNumberCounters (scope, lastNumber) VALUES (:scope, :lastNumber) ON DUPLICATE KEY UPDATE lastNumber = GREATEST(lastNumber, :lastNumber)', { transaction, replacements: { scope: `course:${code}001`, lastNumber } })
      }
    })
  },
  async down() { throw new Error('Course prefix and sequence history must be preserved; restore a verified backup.') }
}
