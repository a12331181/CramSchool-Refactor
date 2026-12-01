'use strict'
module.exports = {
  async up(q, S) {
    await q.createTable('ShiftTemplates', {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      TeacherWorkPolicyId: { type: S.INTEGER, allowNull: false, unique: true, references: { model: 'TeacherWorkPolicies', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
      startsOn: { type: S.DATEONLY, allowNull: false },
      week: { type: S.JSON, allowNull: false },
      generatedThrough: { type: S.DATEONLY, allowNull: true },
      createdBy: { type: S.INTEGER, allowNull: false, references: { model: 'Users', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
      createdAt: { type: S.DATE(3), allowNull: false }
    }, { engine: 'InnoDB' })
  },
  async down() { throw Error('Shift template history must be preserved.') }
}
