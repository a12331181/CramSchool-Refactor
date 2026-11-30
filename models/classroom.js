module.exports = (sequelize, DataTypes) =>
  sequelize.define(
    'Classroom',
    {
      name: { type: DataTypes.STRING(80), allowNull: false, unique: true },
      isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      hasBeenUsed: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
    },
    { timestamps: false }
  )
