module.exports=(sequelize,D)=>sequelize.define('InventoryMovement',{
 CorrectsMovementId:{type:D.INTEGER,allowNull:true},CourseInventoryId:{type:D.INTEGER,allowNull:false},actorId:{type:D.INTEGER,allowNull:false},kind:{type:D.STRING(24),allowNull:false},delta:{type:D.INTEGER,allowNull:false},balanceAfter:{type:D.INTEGER.UNSIGNED,allowNull:false},name:{type:D.STRING(120),allowNull:false},unit:{type:D.STRING(40),allowNull:false},reason:{type:D.STRING(255),allowNull:false},occurredAt:{type:D.DATE(3),allowNull:false}
},{tableName:'InventoryMovements',timestamps:false})
