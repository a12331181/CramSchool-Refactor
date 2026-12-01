'use strict'
module.exports = {
  async up(q, S) {
    const ref = (model, allowNull = false) => ({ type: S.INTEGER, allowNull, references: { model, key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    await q.createTable('TeacherClockCorrections', {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false }, TeacherId: ref('Teachers'), workDate: { type: S.DATEONLY, allowNull: false },
      requestedBy: ref('Users'), proposedEvents: { type: S.JSON, allowNull: false }, basis: { type: S.CHAR(64), allowNull: false }, reason: { type: S.STRING(255), allowNull: false },
      status: { type: S.ENUM('pending', 'approved', 'rejected'), allowNull: false }, reviewedBy: ref('Users', true), reviewReason: { type: S.STRING(255), allowNull: true },
      reviewedAt: { type: S.DATE(3), allowNull: true }, createdAt: { type: S.DATE(3), allowNull: false }
    }, { engine: 'InnoDB' })
  },
  async down() { throw Error('Clock correction history must be preserved.') }
}
