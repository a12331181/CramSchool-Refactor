'use strict'
const pk=S=>({type:S.INTEGER,primaryKey:true,autoIncrement:true,allowNull:false})
const fk=(S,model,nullable=false)=>({type:S.INTEGER,allowNull:nullable,references:{model,key:'id'},onDelete:'RESTRICT',onUpdate:'RESTRICT'})
module.exports={async up(q,S){
 require('../utils/workforceUtc').assertWorkforceUtc(q.sequelize)
 await q.createTable('ExpenseTemplates',{id:pk(S),generatedThrough:{type:S.CHAR(7),allowNull:true}},{engine:'InnoDB'})
 await q.createTable('ExpenseVersions',{id:pk(S),ExpenseTemplateId:fk(S,'ExpenseTemplates'),effectiveMonth:{type:S.CHAR(7),allowNull:false},name:{type:S.STRING(120),allowNull:false},amount:{type:S.INTEGER.UNSIGNED,allowNull:true},dueDay:{type:S.INTEGER.UNSIGNED,allowNull:false},leadDays:{type:S.INTEGER.UNSIGNED,allowNull:false},isActive:{type:S.BOOLEAN,allowNull:false},actorId:fk(S,'Users'),reason:{type:S.STRING(255),allowNull:false},recordedAt:{type:S.DATE(3),allowNull:false}},{engine:'InnoDB'})
 await q.addIndex('ExpenseVersions',['ExpenseTemplateId','effectiveMonth'],{unique:true,name:'uq_expense_version_month'})
 await q.createTable('ExpenseObligations',{id:pk(S),ExpenseTemplateId:fk(S,'ExpenseTemplates',true),ExpenseVersionId:fk(S,'ExpenseVersions',true),billingMonth:{type:S.CHAR(7),allowNull:false},name:{type:S.STRING(120),allowNull:false},initialAmount:{type:S.INTEGER.UNSIGNED,allowNull:true},amount:{type:S.INTEGER.UNSIGNED,allowNull:true},dueOn:{type:S.DATEONLY,allowNull:false},leadDays:{type:S.INTEGER.UNSIGNED,allowNull:false},version:{type:S.INTEGER.UNSIGNED,allowNull:false,defaultValue:0},isCancelled:{type:S.BOOLEAN,allowNull:false,defaultValue:false},createdAt:{type:S.DATE(3),allowNull:false}},{engine:'InnoDB'})
 await q.addIndex('ExpenseObligations',['ExpenseTemplateId','billingMonth'],{unique:true,name:'uq_expense_obligation_month'})
 await q.addIndex('ExpenseObligations',['billingMonth'],{name:'ix_expense_billing_month'})
},async down(){throw Error('Expense history must be preserved.')}}
