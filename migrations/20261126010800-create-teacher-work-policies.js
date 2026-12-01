'use strict'
module.exports = {
  async up(q, S) {
    const fields = {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      TeacherId: { type: S.INTEGER, allowNull: false, references: { model: 'Teachers', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
      effectiveOn: { type: S.DATEONLY, allowNull: false },
      mode: { type: S.ENUM('fixed', 'flexible', 'teaching_only'), allowNull: false },
      lateTolerance: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
      earlyTolerance: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
      createdBy: { type: S.INTEGER, allowNull: false, references: { model: 'Users', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
      createdAt: { type: S.DATE(3), allowNull: false }
    }
    // 單次 CREATE TABLE 含唯一鍵；MySQL DDL 非交易式，不假定既有同名表可安全沿用。
    await q.createTable('TeacherWorkPolicies', fields, { engine: 'InnoDB', uniqueKeys: { uq_teacher_policy_day: { fields: ['TeacherId', 'effectiveOn'] } } })
  },
  async down() { throw Error('Teacher work policy history must be preserved; restore a verified backup.') }
}
