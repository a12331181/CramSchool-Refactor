module.exports = (sequelize, DataTypes) =>
  sequelize.define(
    'RecordAttachment',
    {
      DiaryId: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'Diaries', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'RESTRICT' },
      MeetingId: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'Meetings', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'RESTRICT' },
      retiredAt: DataTypes.DATE(3),
      name: { type: DataTypes.STRING(180), allowNull: false },
      mime: { type: DataTypes.STRING(100), allowNull: false },
      data: { type: DataTypes.BLOB('medium'), allowNull: false }
    },
    { timestamps: false, defaultScope: { attributes: { exclude: ['data'] } } }
  )
