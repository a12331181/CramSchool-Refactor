'use strict'
const fk=(S,model,allowNull=false)=>({type:S.INTEGER,allowNull,references:{model,key:'id'},onDelete:'RESTRICT',onUpdate:'RESTRICT'})
module.exports={
 async up(q,S){
  await q.createTable('InventoryTransfers',{
   id:{type:S.INTEGER,primaryKey:true,autoIncrement:true,allowNull:false},SourceInventoryId:fk(S,'CourseInventories'),DestinationInventoryId:fk(S,'CourseInventories'),actorId:fk(S,'Users'),
   quantity:{type:S.INTEGER.UNSIGNED,allowNull:false},requestKey:{type:S.CHAR(36),allowNull:false},requestDigest:{type:S.CHAR(64),allowNull:false},reason:{type:S.STRING(255),allowNull:false},occurredAt:{type:S.DATE(3),allowNull:false}
  },{engine:'InnoDB'})
  await q.addIndex('InventoryTransfers',['requestKey'],{unique:true,name:'uq_inventory_transfer_request'})
  await q.addColumn('InventoryMovements','InventoryTransferId',fk(S,'InventoryTransfers',true))
  await q.addIndex('InventoryMovements',['InventoryTransferId','kind'],{unique:true,name:'uq_inventory_transfer_side'})
 },
 async down(){throw Error('Inventory transfer history must be preserved.')}
}
