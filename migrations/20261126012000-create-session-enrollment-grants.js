'use strict'
module.exports = {
  async up(q, S) {
    require('../utils/workforceUtc').assertWorkforceUtc(q.sequelize)
    const ref = model => ({ type: S.INTEGER, allowNull: false, references: { model, key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    await q.createTable('SessionEnrollmentGrants', {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      CalendarId: ref('Calendars'), CourseId: ref('Courses'), StudentId: ref('Students'), EnrollmentId: ref('Enrollments'),
      calendarVersion: { type: S.INTEGER, allowNull: false }, startAt: { type: S.DATE(3), allowNull: false }, endAt: { type: S.DATE(3), allowNull: false },
      grantedBy: ref('Users'), reason: { type: S.STRING(255), allowNull: false },
      createdAt: { type: S.DATE(3), allowNull: false }, updatedAt: { type: S.DATE(3), allowNull: false }
    }, { engine: 'InnoDB', uniqueKeys: { uq_session_enrollment_grant: { fields: ['CalendarId', 'StudentId'] } } })
  },
  async down() { throw Error('Session eligibility grants are historical evidence; preserve them.') }
}
