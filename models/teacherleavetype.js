module.exports = (sequelize, D) => sequelize.define('TeacherLeaveType', {
  name: { type:D.STRING(80), allowNull:false, unique:true }, isActive:{type:D.BOOLEAN,allowNull:false,defaultValue:true}, version:{type:D.INTEGER,allowNull:false,defaultValue:0}
}, { timestamps:false, tableName:'TeacherLeaveTypes' })
