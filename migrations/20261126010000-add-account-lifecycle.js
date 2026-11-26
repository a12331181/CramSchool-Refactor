'use strict'

module.exports = {
  async up(q, S) {
    // MySQL DDL 不保證交易式回滾。停寫並備份，先檢查離職管理員的影響。
    const [rows] = await q.sequelize.query(`SELECT u.id,
      EXISTS(SELECT 1 FROM Teachers t WHERE t.UserId = u.id AND t.status = 3) AS resigned
      FROM Users u WHERE u.isAdmin = 1`)
    if (rows.length && rows.every(row => Number(row.resigned) === 1)) {
      throw Error('所有現有管理員均關聯離職教師；請先確認有效管理員，未修改 Schema。')
    }
    await q.sequelize.query(`ALTER TABLE Users
      ADD COLUMN isActive TINYINT(1) NOT NULL DEFAULT 1,
      ADD COLUMN sessionVersion INT NOT NULL DEFAULT 1`)
    await q.sequelize.query(`UPDATE Users u SET u.isActive = 0
      WHERE EXISTS (SELECT 1 FROM Teachers t WHERE t.UserId = u.id AND t.status = 3)`)
    await q.createTable('AccountWrites', { id: { type: S.INTEGER, primaryKey: true, allowNull: false } }, { engine: 'InnoDB' })
    await q.bulkInsert('AccountWrites', [{ id: 1 }])
  },
  async down(q) {
    const [rows] = await q.sequelize.query('SELECT id FROM Users WHERE isActive = 0 OR sessionVersion <> 1 LIMIT 1')
    if (rows.length) throw Error('已有停用或 Session 撤銷資料，禁止直接移除保護欄位；請採前向修復或經確認的備份還原。')
    await q.dropTable('AccountWrites')
    await q.sequelize.query('ALTER TABLE Users DROP COLUMN isActive, DROP COLUMN sessionVersion')
  }
}
