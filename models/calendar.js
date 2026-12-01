'use strict';

const COURSE_SESSION_STATUS = require('../constants/courseSessionStatus')

const { Model } = require('sequelize');
module.exports = (sequelize, DataTypes) => {
  class Calendar extends Model {
    static associate(models) {
      Calendar.belongsTo(models.Classroom, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
      Calendar.belongsTo(models.Course, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
      Calendar.hasMany(models.Attend, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
      Calendar.belongsTo(models.Teacher, {
        foreignKey: 'TeacherId', onDelete: 'RESTRICT', onUpdate: 'RESTRICT'
      })
    }
  };
  Calendar.init({
    ClassroomId: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'Classrooms', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    sessionKind: { type: DataTypes.ENUM('regular', 'standalone_makeup'), allowNull: false, defaultValue: 'regular' },
    date: DataTypes.STRING,
    content: DataTypes.TEXT,
    CourseId: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'Courses', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    period: DataTypes.INTEGER,
    isActive: DataTypes.BOOLEAN,
    startAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    endAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    status: {
      type: DataTypes.STRING(16),
      allowNull: true,
      validate: {
        isIn: [Object.values(COURSE_SESSION_STATUS)]
      }
    },
    TeacherId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'Teachers', key: 'id' },
      onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      validate: {
        isInt: true,
        min: 1
      }
    },
    version: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      validate: {
        isInt: true,
        min: 0
      }
    }
  }, {
    sequelize,
    modelName: 'Calendar',
  });
  return Calendar;
};