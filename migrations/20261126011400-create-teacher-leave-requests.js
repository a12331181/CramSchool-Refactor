'use strict'
module.exports={
  async up(q,S){
    const ref=(model,allowNull=false)=>({type:S.INTEGER,allowNull,references:{model,key:'id'},onDelete:'RESTRICT',onUpdate:'RESTRICT'})
    await q.createTable('TeacherLeaveRequests',{
      id:{type:S.INTEGER,primaryKey:true,autoIncrement:true,allowNull:false},TeacherId:ref('Teachers'),TeacherLeaveTypeId:ref('TeacherLeaveTypes'),typeName:{type:S.STRING(80),allowNull:false},
      startAt:{type:S.DATE(3),allowNull:false},endAt:{type:S.DATE(3),allowNull:false},reason:{type:S.STRING(255),allowNull:false},requestedBy:ref('Users'),
      status:{type:S.ENUM('pending','approved','rejected','revoked'),allowNull:false},version:{type:S.INTEGER,allowNull:false,defaultValue:0},
      reviewedBy:ref('Users',true),reviewedAt:{type:S.DATE(3),allowNull:true},reviewReason:{type:S.STRING(255),allowNull:true},createdAt:{type:S.DATE(3),allowNull:false}
    },{engine:'InnoDB'})
  },
  async down(){throw Error('Teacher leave history must be preserved.')}
}
