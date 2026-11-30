'use strict';
const { Model } = require('sequelize');
const { isTeacherNumber } = require('../utils/teacherNumber')

module.exports = (sequelize, DataTypes) => {
  class User extends Model {
    static associate(models) {
      User.hasOne(models.Teacher, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    }
  };
  User.init({
    userNo: {
      type: DataTypes.CHAR(11),
      allowNull: true,
      unique: 'uq_users_user_no',
      validate: {
        isValidUserNo(value) {
          if (value == null) return

          if (!isTeacherNumber(value)) throw new Error('教師編號必須是 T 加 10 碼數字')
        }
      }
    },
    name: DataTypes.STRING,
    email: {
      type: DataTypes.STRING,
      unique: 'uq_users_email'
    },
    password: DataTypes.STRING,
    isAdmin: DataTypes.BOOLEAN,
    isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    sessionVersion: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1, validate: { isInt: true, min: 1 } }
  }, {
    sequelize,
    modelName: 'User',
  });
  return User;
};