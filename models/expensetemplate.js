module.exports=(sequelize,D)=>sequelize.define('ExpenseTemplate',{generatedThrough:{type:D.CHAR(7),allowNull:true}},{tableName:'ExpenseTemplates',timestamps:false})
