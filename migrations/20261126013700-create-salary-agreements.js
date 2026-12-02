'use strict'
module.exports={async up(q,S){
 const fk=(model,nullable=false)=>({type:S.INTEGER,allowNull:nullable,references:{model,key:'id'},onDelete:'RESTRICT',onUpdate:'RESTRICT'})
 await q.createTable('SalaryAgreements',{id:{type:S.INTEGER,primaryKey:true,autoIncrement:true,allowNull:false},TeacherId:fk('Teachers'),CourseId:fk('Courses',true),scope:{type:S.STRING(40),allowNull:false},effectiveOn:{type:S.DATEONLY,allowNull:false},kind:{type:S.STRING(24),allowNull:false},rate:{type:S.INTEGER.UNSIGNED,allowNull:false},isActive:{type:S.BOOLEAN,allowNull:false},actorId:fk('Users'),reason:{type:S.STRING(255),allowNull:false},recordedAt:{type:S.DATE(3),allowNull:false}},{engine:'InnoDB'})
 await q.addIndex('SalaryAgreements',['TeacherId','scope','effectiveOn'],{unique:true,name:'uq_salary_agreement_version'})
},async down(){throw Error('Salary agreement history must be preserved.')}}
