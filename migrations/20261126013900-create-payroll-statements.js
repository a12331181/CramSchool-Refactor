'use strict'
module.exports={async up(q,S){
 const pk=()=>({type:S.INTEGER,primaryKey:true,autoIncrement:true,allowNull:false})
 const fk=(model,allowNull=false)=>({type:S.INTEGER,allowNull,references:{model,key:'id'},onDelete:'RESTRICT',onUpdate:'RESTRICT'})
 await q.createTable('PayrollStatements',{id:pk(),TeacherId:fk('Teachers'),salaryMonth:{type:S.CHAR(7),allowNull:false},status:{type:S.ENUM('draft','verified'),allowNull:false},version:{type:S.INTEGER.UNSIGNED,allowNull:false,defaultValue:0},snapshot:{type:S.JSON,allowNull:true},sourceDigest:{type:S.CHAR(64),allowNull:true},amount:{type:S.INTEGER.UNSIGNED,allowNull:true},verifiedBy:fk('Users',true),verifiedAt:{type:S.DATE(3),allowNull:true},createdAt:{type:S.DATE(3),allowNull:false}},{engine:'InnoDB'})
 await q.addIndex('PayrollStatements',['TeacherId','salaryMonth'],{unique:true,name:'uq_payroll_teacher_month'})
 await q.addIndex('PayrollStatements',['salaryMonth','status'],{name:'ix_payroll_month_status'})
 await q.createTable('PayrollReviews',{id:pk(),PayrollStatementId:fk('PayrollStatements'),revision:{type:S.INTEGER.UNSIGNED,allowNull:false},action:{type:S.ENUM('verify','revoke'),allowNull:false},snapshot:{type:S.JSON,allowNull:false},sourceDigest:{type:S.CHAR(64),allowNull:false},actorId:fk('Users'),reason:{type:S.STRING(255),allowNull:false},recordedAt:{type:S.DATE(3),allowNull:false}},{engine:'InnoDB'})
 await q.addIndex('PayrollReviews',['PayrollStatementId','revision'],{unique:true,name:'uq_payroll_review_revision'})
},async down(){throw Error('Payroll statement and review history must be preserved.')}}
