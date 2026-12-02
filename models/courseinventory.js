module.exports=(sequelize,D)=>sequelize.define('CourseInventory',{
 safetyStock:{type:D.INTEGER.UNSIGNED,allowNull:true,defaultValue:null},CourseId:{type:D.INTEGER,allowNull:false},name:{type:D.STRING(120),allowNull:false},nameKey:{type:D.STRING(120),allowNull:false},unit:{type:D.STRING(40),allowNull:false},quantity:{type:D.INTEGER.UNSIGNED,allowNull:false,defaultValue:0},isActive:{type:D.BOOLEAN,allowNull:false,defaultValue:true},version:{type:D.INTEGER.UNSIGNED,allowNull:false,defaultValue:0}
},{tableName:'CourseInventories',timestamps:false})
