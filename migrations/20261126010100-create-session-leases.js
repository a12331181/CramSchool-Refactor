'use strict'

module.exports = {
  async up(q, S) {
    await q.createTable('SessionLeases', {
      id: { type: S.CHAR(36), primaryKey: true, allowNull: false },
      UserId: { type: S.INTEGER, allowNull: false, references: { model: 'Users', key: 'id' }, onDelete: 'CASCADE' },
      sessionVersion: { type: S.INTEGER, allowNull: false },
      issuedAt: { type: S.DATE(3), allowNull: false },
      lastSeenAt: { type: S.DATE(3), allowNull: false }
    }, { engine: 'InnoDB' })
    await q.addIndex('SessionLeases', ['lastSeenAt'], { name: 'idx_sessionleases_last_seen' })
  },
  async down(q) {
    // 僅暫存的登入租約，不是業務或稽核資料。回復時所有登入一律失效。
    await q.bulkDelete('SchoolSessions', {})
    await q.dropTable('SessionLeases')
  }
}
