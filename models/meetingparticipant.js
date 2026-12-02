module.exports = (sequelize, DataTypes) => sequelize.define('MeetingParticipant', {
  MeetingId: { type: DataTypes.INTEGER, allowNull: false },
  UserId: { type: DataTypes.INTEGER, allowNull: false }
}, { timestamps: false, indexes: [{ unique: true, fields: ['MeetingId', 'UserId'] }] })
