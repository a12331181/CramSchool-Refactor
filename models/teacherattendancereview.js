module.exports = (sequelize, D) => sequelize.define('TeacherAttendanceReview', {
  TeacherId: { type: D.INTEGER, allowNull: false }, month: { type: D.CHAR(7), allowNull: false }, revision: { type: D.INTEGER, allowNull: false },
  sourceDigest: { type: D.CHAR(64), allowNull: false }, snapshot: { type: D.JSON, allowNull: false },
  status: { type: D.ENUM('reviewed', 'reviewed_with_issues'), allowNull: false },
  reviewedBy: { type: D.INTEGER, allowNull: false }, reason: { type: D.STRING(255), allowNull: false }, reviewedAt: { type: D.DATE(3), allowNull: false }
}, { timestamps: false, tableName: 'TeacherAttendanceReviews', indexes: [{ unique: true, fields: ['TeacherId','month','revision'] }] })
