'use strict';
const {
  Model
} = require('sequelize');
module.exports = (sequelize, DataTypes) => {
  class Payment extends Model {
    static associate(models) {
      Payment.belongsTo(models.TuitionBill, {
        foreignKey: { name: 'TuitionBillId', allowNull: true },
        onDelete: 'RESTRICT',
        onUpdate: 'RESTRICT'
      })
      Payment.belongsTo(models.TuitionPaymentGroup, {
        foreignKey: { name: 'TuitionPaymentGroupId', allowNull: true },
        onDelete: 'RESTRICT',
        onUpdate: 'RESTRICT'
      })
    }
  };
  Payment.init({
    time: DataTypes.STRING,
    amount: DataTypes.INTEGER,
    isPaid: DataTypes.BOOLEAN,
    paymentMethod: DataTypes.STRING(8),
    paymentNote: DataTypes.STRING(255),
    recordedBy: DataTypes.INTEGER,
    requestKey: DataTypes.CHAR(36),
    requestDigest: DataTypes.CHAR(64),
    correctedAt: DataTypes.DATE(3),
    correctedBy: DataTypes.INTEGER,
    correctionReason: DataTypes.STRING(255),
    TuitionId: DataTypes.INTEGER,
  }, {
    sequelize,
    modelName: 'Payment',
  });
  return Payment;
};