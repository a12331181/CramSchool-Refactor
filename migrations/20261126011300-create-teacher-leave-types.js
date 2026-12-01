'use strict'
module.exports={
  async up(q,S){await q.createTable('TeacherLeaveTypes',{
    id:{type:S.INTEGER,primaryKey:true,autoIncrement:true,allowNull:false},name:{type:S.STRING(80),allowNull:false,unique:true},isActive:{type:S.BOOLEAN,allowNull:false,defaultValue:true},version:{type:S.INTEGER,allowNull:false,defaultValue:0}
  },{engine:'InnoDB'})},
  async down(){throw Error('Teacher leave history must be preserved.')}
}
