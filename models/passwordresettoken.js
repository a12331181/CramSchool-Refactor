const { Model } = require('sequelize')

module.exports = (sequelize, DataTypes) => {
  class PasswordResetToken extends Model {}
  PasswordResetToken.init({
    UserId: { type: DataTypes.INTEGER, primaryKey: true, allowNull: false },
    tokenHash: { type: DataTypes.CHAR(64), allowNull: false, unique: true },
    issuedVersion: { type: DataTypes.INTEGER, allowNull: false },
    issuedByUserId: { type: DataTypes.INTEGER, allowNull: false },
    expiresAt: { type: DataTypes.DATE(3), allowNull: false },
    usedAt: { type: DataTypes.DATE(3), allowNull: true },
    revokedAt: { type: DataTypes.DATE(3), allowNull: true }
  }, { sequelize, modelName: 'PasswordResetToken' })
  return PasswordResetToken
}
