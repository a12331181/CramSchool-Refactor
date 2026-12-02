'use strict'
module.exports={async up(q,S){
 const fk=(model,allowNull=false)=>({type:S.INTEGER,allowNull,references:{model,key:'id'},onDelete:'RESTRICT',onUpdate:'RESTRICT'})
 await q.addColumn('PayrollStatements','currentAmount',{type:S.INTEGER.UNSIGNED,allowNull:true})
 await q.addColumn('PayrollStatements','ledgerVersion',{type:S.INTEGER.UNSIGNED,allowNull:false,defaultValue:0})
 await q.sequelize.query("UPDATE PayrollStatements SET currentAmount = amount WHERE status = 'verified'")
 await q.createTable('PayrollEvents',{id:{type:S.INTEGER,primaryKey:true,autoIncrement:true,allowNull:false},PayrollStatementId:fk('PayrollStatements'),actorId:fk('Users'),kind:{type:S.STRING(20),allowNull:false},amount:{type:S.INTEGER.UNSIGNED,allowNull:true},cashOn:{type:S.DATEONLY,allowNull:true},paymentMethod:{type:S.STRING(8),allowNull:true},sourceEventId:fk('PayrollEvents',true),correctsEventId:fk('PayrollEvents',true),adjustmentKind:{type:S.STRING(16),allowNull:true},sourceRef:{type:S.STRING(120),allowNull:true},delta:{type:S.INTEGER,allowNull:true},reason:{type:S.STRING(255),allowNull:false},requestKey:{type:S.CHAR(36),allowNull:false},requestDigest:{type:S.CHAR(64),allowNull:false},recordedAt:{type:S.DATE(3),allowNull:false}},{engine:'InnoDB'})
 await q.addIndex('PayrollEvents',['requestKey'],{unique:true,name:'uq_payroll_event_request'})
 await q.addIndex('PayrollEvents',['PayrollStatementId','sourceRef'],{unique:true,name:'uq_payroll_adjust_source'})
 await q.addIndex('PayrollEvents',['PayrollStatementId','id'],{name:'ix_payroll_event_statement'})
 await q.addIndex('PayrollEvents',['cashOn'],{name:'ix_payroll_event_cash_date'})
},async down(){throw Error('Payroll payment history must be preserved.')}}
