'use strict'
module.exports = {
  async up(q, S) {
    const ref = model => ({ type: S.INTEGER, allowNull: false, references: { model, key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    if (require('../config/runtime').getDatabaseConfig().timezone !== '+00:00') throw Error('Clock events require UTC database configuration.')
    await q.createTable('TeacherClockEvents', {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      TeacherId: ref('Teachers'), actorId: ref('Users'), workDate: { type: S.DATEONLY, allowNull: false },
      kind: { type: S.ENUM('clock_in', 'break_start', 'break_end', 'clock_out'), allowNull: false },
      occurredAt: { type: S.DATE(3), allowNull: false }, requestKey: { type: S.CHAR(36), allowNull: false }, flags: { type: S.JSON, allowNull: false }
    }, { engine: 'InnoDB', uniqueKeys: { uq_teacher_clock_request: { fields: ['TeacherId', 'requestKey'] } } })
  },
  async down() { throw Error('Original clock events must be preserved.') }
}
