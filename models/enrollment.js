'use strict'

const { Model } = require('sequelize')
const ENROLLMENT_STATUS = require('../constants/enrollmentStatus')

module.exports = (sequelize, DataTypes) => {
  class Enrollment extends Model {}

  Enrollment.init({
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },

    StudentId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'Students', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },

    CourseId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'Courses', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },

    startsOn: {
      type: DataTypes.DATEONLY,
      allowNull: true
    },

    endsOn: {
      type: DataTypes.DATEONLY,
      allowNull: true
    },

    startsAt: { type: DataTypes.DATE(3), allowNull: true },
    endsAt: { type: DataTypes.DATE(3), allowNull: true },

    status: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: ENROLLMENT_STATUS.ACTIVE,
      validate: {
        isIn: [Object.values(ENROLLMENT_STATUS)]
      }
    }
  }, {
    sequelize,
    modelName: 'Enrollment'
  })

  return Enrollment
}
