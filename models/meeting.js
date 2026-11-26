'use strict';
const {
  Model
} = require('sequelize');
module.exports = (sequelize, DataTypes) => {
  class Meeting extends Model {
    static associate(models) {
      Meeting.belongsTo(models.Teacher, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    }
  };
  Meeting.init({
    date: DataTypes.STRING,
    richText: DataTypes.BOOLEAN,
    subject: DataTypes.STRING,
    content: DataTypes.TEXT,
    TeacherId: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'Teachers', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }
  }, {
    sequelize,
    modelName: 'Meeting',
  });
  return Meeting;
};