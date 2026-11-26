'use strict';

const ATTEND_STATUS = require('../constants/attendStatus')
const { Model } = require('sequelize');

module.exports = (sequelize, DataTypes) => {
  class Attend extends Model {
    static associate(models) {
      Attend.belongsTo(models.Student, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
      Attend.belongsTo(models.Calendar, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    }
  };
  Attend.init({
    CalendarId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'Calendars', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    StudentId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'Students', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    isAttend: DataTypes.BOOLEAN,
    reason: DataTypes.STRING,
    status: {
      type: DataTypes.STRING(16),
      allowNull: true,
      validate: {
        isIn: [Object.values(ATTEND_STATUS)]
      }
    },
    EnrollmentId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'Enrollments', key: 'id' },
      onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      validate: { isInt: true, min: 1 }
    },
    recordedBy: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'Users', key: 'id' },
      onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      validate: { isInt: true, min: 1 }
    },
    version: {
      type: DataTypes.INTEGER,
      allowNull: true,
      validate: { isInt: true, min: 0 }
    }
  }, {
    sequelize,
    modelName: 'Attend',
  });
  return Attend;
};