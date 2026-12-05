'use strict';

const { Model } = require('sequelize');
const ENROLLMENT_STATUS = require('../constants/enrollmentStatus')

module.exports = (sequelize, DataTypes) => {
  class Student extends Model {
    static associate(models) {
      Student.belongsToMany(models.Course, {
        onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
        through: {
          model: models.Enrollment,
          unique: false,
          scope: {
            status: ENROLLMENT_STATUS.ACTIVE
          }
        },
        foreignKey: 'StudentId',
        otherKey: 'CourseId',
        as: 'EnrolledCourses'
      })
      Student.hasMany(models.Attend, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    }
  };
  Student.init({
    studentNo: {
      type: DataTypes.CHAR(11),
      allowNull: true,
      unique: 'uq_students_student_no',
      validate: { len: [11, 11], is: /^S\d{10}$/ }
    },
    name: DataTypes.STRING,
    sex: DataTypes.STRING,
    birth: DataTypes.STRING,
    school: DataTypes.STRING,
    grade: DataTypes.STRING,
    tel: DataTypes.STRING,
    address: DataTypes.STRING,
    image: DataTypes.STRING,
    status: DataTypes.INTEGER,
    teachingNote: DataTypes.TEXT,
    administrativeNote: DataTypes.TEXT,
    lastGradePromotionSchoolYear: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: true, defaultValue: null },
    version: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  }, {
    sequelize,
    modelName: 'Student',
  });
  return Student;
};