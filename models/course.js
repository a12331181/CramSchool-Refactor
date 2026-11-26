'use strict';

const { Model } = require('sequelize');
const ENROLLMENT_STATUS = require('../constants/enrollmentStatus')

module.exports = (sequelize, DataTypes) => {
  class Course extends Model {
    static associate(models) {
      Course.belongsTo(models.Teacher, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
      Course.belongsToMany(models.Student, {
        onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
        through: {
          model: models.Enrollment,
          unique: false,
          scope: {
            status: ENROLLMENT_STATUS.ACTIVE
          }
        },
        foreignKey: 'CourseId',
        otherKey: 'StudentId',
        as: 'EnrolledStudents'
      })
      Course.hasMany(models.Calendar, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
      Course.hasMany(models.Diary, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    }
  };
  Course.init({
    courseNo: {
      type: DataTypes.CHAR(9),
      allowNull: true,
      unique: 'uq_courses_course_no',
      validate: { len: [9, 9], is: /^[A-Z]{2}\d{7}$/ }
    },
    name: DataTypes.STRING,
    time: DataTypes.STRING,
    type: DataTypes.STRING,
    price: DataTypes.INTEGER,
    TeacherId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'Teachers', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    isActive: DataTypes.BOOLEAN
  }, {
    sequelize,
    modelName: 'Course',
  });
  return Course;
};