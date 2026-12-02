'use strict'
module.exports={
 async up(q,S){
  await q.addColumn('InventoryMovements','CorrectsMovementId',{type:S.INTEGER,allowNull:true,references:{model:'InventoryMovements',key:'id'},onDelete:'RESTRICT',onUpdate:'RESTRICT'})
  await q.addIndex('InventoryMovements',['CorrectsMovementId'],{unique:true,name:'uq_inventory_single_correction'})
 },
 async down(){throw Error('Inventory correction history must be preserved.')}
}
