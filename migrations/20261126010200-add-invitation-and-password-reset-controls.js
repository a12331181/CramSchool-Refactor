'use strict'

module.exports = {
  async up(q, S) {
    // 舊邀請仍可使用至原到期日；過去已刪除的邀請不可重建歷史。
    await q.sequelize.query(`ALTER TABLE TeacherInvitations
      ADD COLUMN usedAt DATETIME(3) NULL,
      ADD COLUMN revokedAt DATETIME(3) NULL,
      ADD COLUMN revokedByUserId INT NULL`)
    await q.createTable('PasswordResetTokens', {
      UserId: { type: S.INTEGER, primaryKey: true, allowNull: false, references: { model: 'Users', key: 'id' }, onDelete: 'CASCADE' },
      tokenHash: { type: S.CHAR(64), allowNull: false, unique: true },
      issuedVersion: { type: S.INTEGER, allowNull: false },
      issuedByUserId: { type: S.INTEGER, allowNull: false, references: { model: 'Users', key: 'id' }, onDelete: 'RESTRICT' },
      expiresAt: { type: S.DATE(3), allowNull: false },
      usedAt: { type: S.DATE(3), allowNull: true },
      revokedAt: { type: S.DATE(3), allowNull: true },
      createdAt: { type: S.DATE(3), allowNull: false },
      updatedAt: { type: S.DATE(3), allowNull: false }
    }, { engine: 'InnoDB' })
  },
  async down(q) {
    // 回到舊程式時不得令已使用或撤銷的邀請再次有效。
    const [rows] = await q.sequelize.query('SELECT email FROM TeacherInvitations WHERE usedAt IS NOT NULL OR revokedAt IS NOT NULL LIMIT 1')
    const [resets] = await q.sequelize.query('SELECT UserId FROM PasswordResetTokens LIMIT 1')
    if (rows.length || resets.length) throw Error('已有邀請或重設狀態歷史，請採前向修復或經確認的備份還原。')
    await q.dropTable('PasswordResetTokens')
    await q.sequelize.query('ALTER TABLE TeacherInvitations DROP COLUMN usedAt, DROP COLUMN revokedAt, DROP COLUMN revokedByUserId')
  }
}
