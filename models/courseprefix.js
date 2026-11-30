module.exports = (sequelize, DataTypes) => sequelize.define('CoursePrefix', {
  code: { type: DataTypes.CHAR(2), allowNull: false, unique: true, validate: { is: /^[A-Z]{2}$/ } },
  name: { type: DataTypes.STRING(80), allowNull: true },
  isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
}, { timestamps: false })
