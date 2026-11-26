'use strict';
const {
  Model
} = require('sequelize');
module.exports = (sequelize, DataTypes) => {
  class Diary extends Model {
    static associate(models) {
      Diary.belongsTo(models.Teacher, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
      Diary.belongsTo(models.Course, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
    }
  };
  Diary.init({
    date: DataTypes.STRING,
    richText: DataTypes.BOOLEAN,
    subject: DataTypes.STRING,
    content: DataTypes.TEXT,
    TeacherId: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'Teachers', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    CourseId: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'Courses', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }
  }, {
    sequelize,
    modelName: 'Diary',
  });
  return Diary;
};