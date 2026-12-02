module.exports=(sequelize,D)=>sequelize.define('InventoryTransfer',{
 SourceInventoryId:{type:D.INTEGER,allowNull:false},DestinationInventoryId:{type:D.INTEGER,allowNull:false},actorId:{type:D.INTEGER,allowNull:false},quantity:{type:D.INTEGER.UNSIGNED,allowNull:false},requestKey:{type:D.CHAR(36),allowNull:false},requestDigest:{type:D.CHAR(64),allowNull:false},reason:{type:D.STRING(255),allowNull:false},occurredAt:{type:D.DATE(3),allowNull:false}
},{tableName:'InventoryTransfers',timestamps:false})
