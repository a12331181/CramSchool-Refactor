'use strict'
module.exports = {
  async up(q, S) {
    require('../utils/workforceUtc').assertWorkforceUtc(q.sequelize)
    await q.createTable('SchoolAnnouncements', {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      title: { type: S.STRING(120), allowNull: false }, content: { type: S.TEXT, allowNull: false },
      publishedOn: { type: S.DATEONLY, allowNull: false }, publishedAt: { type: S.DATE(3), allowNull: false },
      createdBy: { type: S.INTEGER, allowNull: false, references: { model: 'Users', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
      version: { type: S.INTEGER, allowNull: false, defaultValue: 0 }, deletedAt: { type: S.DATE(3), allowNull: true }
    }, { engine: 'InnoDB' })
  },
  async down() { throw Error('Announcement history must be preserved.') }
}
