'use strict';
const { Model } = require('sequelize');

module.exports = (sequelize, DataTypes) => {
  class User extends Model {
    static associate(models) {
      User.hasOne(models.Teacher, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    }
  };
  User.init({
    userNo: {
      type: DataTypes.CHAR(10),
      allowNull: true,
      unique: 'uq_users_user_no',
      validate: {
        isValidUserNo(value) {
          if (value == null) return

          if (
            typeof value !== 'string' ||
            value.length !== 10 ||
            !/^[0-9]{10}$/.test(value)
          ) {
            throw new Error('帳號編號必須是 10 碼數字字串')
          }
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