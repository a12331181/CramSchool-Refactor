module.exports = (sequelize, D) => sequelize.define('TeacherShift', {
  TeacherId: { type: D.INTEGER, allowNull: false }, TeacherWorkPolicyId: { type: D.INTEGER, allowNull: false }, ShiftTemplateId: { type: D.INTEGER, allowNull: true },
  workDate: { type: D.DATEONLY, allowNull: false }, segments: { type: D.JSON, allowNull: false },
  source: { type: D.STRING(16), allowNull: false }, version: { type: D.INTEGER, allowNull: false, defaultValue: 0 },
  createdAt: { type: D.DATE(3), allowNull: false }
}, { timestamps: false, tableName: 'TeacherShifts', indexes: [{ unique: true, fields: ['TeacherId', 'workDate'] }] })
