'use strict'
module.exports = {
  async up(q, S) {
    // 舊系統無法證明曾經調課離開的教室從未使用，保守保留其名稱。
    const fields = await q.describeTable('Classrooms')
    if (!fields.isActive) await q.addColumn('Classrooms', 'isActive', { type: S.BOOLEAN, allowNull: false, defaultValue: true })
    if (!fields.hasBeenUsed) await q.addColumn('Classrooms', 'hasBeenUsed', { type: S.BOOLEAN, allowNull: false, defaultValue: true })
    if (!fields.version) await q.addColumn('Classrooms', 'version', { type: S.INTEGER, allowNull: false, defaultValue: 0 })
    // 已有列保留 true；只有未來建立的教室預設為 false。
    await q.changeColumn('Classrooms', 'hasBeenUsed', { type: S.BOOLEAN, allowNull: false, defaultValue: false })
  },
  async down() { throw new Error('Classroom lifecycle history must be preserved; restore a verified backup.') }
}
