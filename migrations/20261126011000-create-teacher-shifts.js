'use strict'
module.exports = {
  async up(q, S) {
    const ref = model => ({ type: S.INTEGER, allowNull: false, references: { model, key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    await q.createTable('TeacherShifts', {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      TeacherId: ref('Teachers'), TeacherWorkPolicyId: ref('TeacherWorkPolicies'), ShiftTemplateId: { ...ref('ShiftTemplates'), allowNull: true },
      workDate: { type: S.DATEONLY, allowNull: false }, segments: { type: S.JSON, allowNull: false },
      source: { type: S.STRING(16), allowNull: false }, version: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
      createdAt: { type: S.DATE(3), allowNull: false }
    }, { engine: 'InnoDB', uniqueKeys: { uq_teacher_shift_day: { fields: ['TeacherId', 'workDate'] } } })
  },
  async down() { throw Error('Teacher shift history must be preserved.') }
}
