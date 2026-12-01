'use strict'
module.exports = {
  async up(q, S) {
    require('../utils/workforceUtc').assertWorkforceUtc(q.sequelize)
    const ref = model => ({ type: S.INTEGER, allowNull: false, references: { model, key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    await q.createTable('MakeupAttempts', {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      MakeupLessonId: ref('MakeupLessons'), CalendarId: ref('Calendars'), StudentId: ref('Students'),
      assignmentVersion: { type: S.INTEGER, allowNull: false }, attendVersion: { type: S.INTEGER, allowNull: false },
      calendarVersion: { type: S.INTEGER, allowNull: false },
      provenance: { type: S.ENUM('assignment','legacy_current'), allowNull: false },
      state: { type: S.ENUM('assigned','cancelled','completed','missed'), allowNull: false },
      activeMarker: { type: S.INTEGER, allowNull: true },
      attendanceStatus: { type: S.ENUM('present','excused','absent'), allowNull: true },
      attendanceReason: { type: S.STRING(255), allowNull: true },
      recordedBy: { ...ref('Users'), allowNull: true }, recordedAt: { type: S.DATE(3), allowNull: true },
      version: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
      createdAt: { type: S.DATE(3), allowNull: false }, updatedAt: { type: S.DATE(3), allowNull: false }
    }, { engine: 'InnoDB', uniqueKeys: {
      uq_makeup_attempt_assignment: { fields: ['MakeupLessonId','assignmentVersion'] },
      uq_makeup_attempt_current: { fields: ['MakeupLessonId','activeMarker'] },
      uq_makeup_attempt_student_session: { fields: ['CalendarId','StudentId','activeMarker'] }
    } })
  },
  async down() { throw Error('Makeup attempt evidence must be preserved.') }
}
