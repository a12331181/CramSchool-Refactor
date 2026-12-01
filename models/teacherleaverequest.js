module.exports = (sequelize,D) => sequelize.define('TeacherLeaveRequest', {
  TeacherId:{type:D.INTEGER,allowNull:false}, TeacherLeaveTypeId:{type:D.INTEGER,allowNull:false}, typeName:{type:D.STRING(80),allowNull:false},
  startAt:{type:D.DATE(3),allowNull:false}, endAt:{type:D.DATE(3),allowNull:false}, reason:{type:D.STRING(255),allowNull:false}, requestedBy:{type:D.INTEGER,allowNull:false},
  status:{type:D.ENUM('pending','approved','rejected','revoked'),allowNull:false}, version:{type:D.INTEGER,allowNull:false,defaultValue:0},
  reviewedBy:{type:D.INTEGER,allowNull:true}, reviewedAt:{type:D.DATE(3),allowNull:true}, reviewReason:{type:D.STRING(255),allowNull:true}, createdAt:{type:D.DATE(3),allowNull:false}
}, {timestamps:false,tableName:'TeacherLeaveRequests'})
