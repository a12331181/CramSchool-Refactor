module.exports = (sequelize, DataTypes) => sequelize.define('SchoolAnnouncement', {
  title: { type: DataTypes.STRING(120), allowNull: false }, content: { type: DataTypes.TEXT, allowNull: false },
  publishedOn: { type: DataTypes.DATEONLY, allowNull: false }, publishedAt: { type: DataTypes.DATE(3), allowNull: false },
  createdBy: { type: DataTypes.INTEGER, allowNull: false }, version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, deletedAt: DataTypes.DATE(3)
}, { timestamps: false })
