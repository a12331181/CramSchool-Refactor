'use strict'
const fk=(S,model)=>({type:S.INTEGER,allowNull:false,references:{model,key:'id'},onDelete:'RESTRICT',onUpdate:'RESTRICT'})
const pk=S=>({type:S.INTEGER,primaryKey:true,autoIncrement:true,allowNull:false})
module.exports={
 async up(q,S){
  require('../utils/workforceUtc').assertWorkforceUtc(q.sequelize)
  await q.createTable('CourseInventories',{
   id:pk(S),CourseId:fk(S,'Courses'),name:{type:S.STRING(120),allowNull:false},nameKey:{type:S.STRING(120),allowNull:false},unit:{type:S.STRING(40),allowNull:false},
   quantity:{type:S.INTEGER.UNSIGNED,allowNull:false,defaultValue:0},isActive:{type:S.BOOLEAN,allowNull:false,defaultValue:true},version:{type:S.INTEGER.UNSIGNED,allowNull:false,defaultValue:0}
  },{engine:'InnoDB'})
  await q.addIndex('CourseInventories',['CourseId','nameKey'],{unique:true,name:'uq_course_inventory_name'})
  await q.createTable('InventoryMovements',{
   id:pk(S),CourseInventoryId:fk(S,'CourseInventories'),actorId:fk(S,'Users'),kind:{type:S.STRING(24),allowNull:false},delta:{type:S.INTEGER,allowNull:false},
   balanceAfter:{type:S.INTEGER.UNSIGNED,allowNull:false},name:{type:S.STRING(120),allowNull:false},unit:{type:S.STRING(40),allowNull:false},reason:{type:S.STRING(255),allowNull:false},occurredAt:{type:S.DATE(3),allowNull:false}
  },{engine:'InnoDB'})
  await q.addIndex('InventoryMovements',['CourseInventoryId','id'],{name:'ix_inventory_movement_history'})
 },
 async down(){throw Error('Inventory ledger is permanent; preserve inventory history.')}
}
