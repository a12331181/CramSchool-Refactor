module.exports = (sequelize, D) => sequelize.define('TeacherClockCorrection', {
  TeacherId: { type: D.INTEGER, allowNull: false }, workDate: { type: D.DATEONLY, allowNull: false },
  requestedBy: { type: D.INTEGER, allowNull: false }, proposedEvents: { type: D.JSON, allowNull: false }, basis: { type: D.CHAR(64), allowNull: false },
  reason: { type: D.STRING(255), allowNull: false }, status: { type: D.ENUM('pending', 'approved', 'rejected'), allowNull: false },
  reviewedBy: { type: D.INTEGER, allowNull: true }, reviewReason: { type: D.STRING(255), allowNull: true },
  reviewedAt: { type: D.DATE(3), allowNull: true }, createdAt: { type: D.DATE(3), allowNull: false }
}, { timestamps: false, tableName: 'TeacherClockCorrections' })
