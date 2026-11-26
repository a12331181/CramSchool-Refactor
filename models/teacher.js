'use strict';
const {
  Model
} = require('sequelize');
module.exports = (sequelize, DataTypes) => {
  class Teacher extends Model {
    static associate(models) {
      Teacher.belongsTo(models.User, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
      Teacher.hasMany(models.Course, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
      Teacher.hasMany(models.Meeting, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
      Teacher.hasMany(models.Diary, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    }
  };
  Teacher.init({
    name: DataTypes.STRING,
    sex: DataTypes.STRING,
    birth: DataTypes.STRING,
    phone: DataTypes.STRING,
    address: DataTypes.STRING,
    education: DataTypes.STRING,
    school: DataTypes.STRING,
    UserId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'Users', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT', unique: 'uq_teachers_user_id' },
    image: DataTypes.STRING,
    status: DataTypes.INTEGER,
  }, {
    sequelize,
    modelName: 'Teacher',
  });
  return Teacher;
};