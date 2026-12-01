module.exports = (sequelize, D) => sequelize.define('ShiftTemplate', {
  TeacherWorkPolicyId: { type: D.INTEGER, allowNull: false, unique: true },
  startsOn: { type: D.DATEONLY, allowNull: false }, week: { type: D.JSON, allowNull: false },
  generatedThrough: { type: D.DATEONLY, allowNull: true }, createdBy: { type: D.INTEGER, allowNull: false },
  createdAt: { type: D.DATE(3), allowNull: false }
}, { timestamps: false, tableName: 'ShiftTemplates' })
