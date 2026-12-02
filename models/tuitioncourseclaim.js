'use strict'
const { Model } = require('sequelize')
module.exports = (sequelize, DataTypes) => {
  class TuitionCourseClaim extends Model {}
  TuitionCourseClaim.init({
    StudentId: { type: DataTypes.INTEGER, allowNull: false },
    TuitionBillId: { type: DataTypes.INTEGER, allowNull: false },
    TuitionBillItemId: { type: DataTypes.INTEGER, allowNull: false },
    sourceKey: { type: DataTypes.STRING(64), allowNull: false },
    releasedAt: { type: DataTypes.DATE(3), allowNull: true }
  }, { sequelize, modelName: 'TuitionCourseClaim', tableName: 'TuitionCourseClaims' })
  return TuitionCourseClaim
}
