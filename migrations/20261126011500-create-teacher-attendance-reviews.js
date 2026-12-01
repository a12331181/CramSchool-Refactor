'use strict'
module.exports = {
  async up(q, S) {
    require('../utils/workforceUtc').assertWorkforceUtc(q.sequelize)
    const ref = model => ({ type: S.INTEGER, allowNull: false, references: { model, key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    await q.createTable('TeacherAttendanceReviews', {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false }, TeacherId: ref('Teachers'),
      month: { type: S.CHAR(7), allowNull: false }, revision: { type: S.INTEGER, allowNull: false }, sourceDigest: { type: S.CHAR(64), allowNull: false },
      snapshot: { type: S.JSON, allowNull: false }, status: { type: S.ENUM('reviewed','reviewed_with_issues'), allowNull: false },
      reviewedBy: ref('Users'), reason: { type: S.STRING(255), allowNull: false }, reviewedAt: { type: S.DATE(3), allowNull: false }
    }, { engine:'InnoDB', uniqueKeys:{uq_teacher_attendance_review_revision:{fields:['TeacherId','month','revision']}} })
  },
  async down() { throw Error('Reviewed attendance history must be preserved.') }
}
