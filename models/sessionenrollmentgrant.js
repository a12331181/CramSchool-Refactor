module.exports = (sequelize, S) => {
  const Grant = sequelize.define('SessionEnrollmentGrant', {
    CalendarId: { type: S.INTEGER, allowNull: false }, CourseId: { type: S.INTEGER, allowNull: false },
    StudentId: { type: S.INTEGER, allowNull: false }, EnrollmentId: { type: S.INTEGER, allowNull: false },
    calendarVersion: { type: S.INTEGER, allowNull: false }, startAt: { type: S.DATE(3), allowNull: false }, endAt: { type: S.DATE(3), allowNull: false },
    grantedBy: { type: S.INTEGER, allowNull: false }, reason: { type: S.STRING(255), allowNull: false }
  }, { tableName: 'SessionEnrollmentGrants' })
  Grant.associate = models => Grant.belongsTo(models.Enrollment, { foreignKey: 'EnrollmentId', onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
  return Grant
}
