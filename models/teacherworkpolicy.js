const { MODES } = require('../constants/workPolicy')
module.exports = (sequelize, D) => sequelize.define('TeacherWorkPolicy', {
  TeacherId: { type: D.INTEGER, allowNull: false, references: { model: 'Teachers', key: 'id' } },
  effectiveOn: { type: D.DATEONLY, allowNull: false },
  mode: { type: D.ENUM(...Object.values(MODES)), allowNull: false },
  lateTolerance: { type: D.INTEGER, allowNull: false, defaultValue: 0 },
  earlyTolerance: { type: D.INTEGER, allowNull: false, defaultValue: 0 },
  createdBy: { type: D.INTEGER, allowNull: false, references: { model: 'Users', key: 'id' } },
  createdAt: { type: D.DATE(3), allowNull: false }
}, { timestamps: false, tableName: 'TeacherWorkPolicies', indexes: [{ unique: true, fields: ['TeacherId', 'effectiveOn'] }] })
