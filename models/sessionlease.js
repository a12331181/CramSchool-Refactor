const { Model } = require('sequelize')

module.exports = (sequelize, DataTypes) => {
  class SessionLease extends Model {}
  SessionLease.init({
    id: { type: DataTypes.CHAR(36), primaryKey: true, allowNull: false },
    UserId: { type: DataTypes.INTEGER, allowNull: false },
    sessionVersion: { type: DataTypes.INTEGER, allowNull: false },
    issuedAt: { type: DataTypes.DATE(3), allowNull: false },
    lastSeenAt: { type: DataTypes.DATE(3), allowNull: false }
  }, { sequelize, modelName: 'SessionLease', tableName: 'SessionLeases', timestamps: false })
  return SessionLease
}
