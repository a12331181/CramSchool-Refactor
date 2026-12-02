'use strict'
module.exports={async up(q,S){
 require('../utils/workforceUtc').assertWorkforceUtc(q.sequelize)
 const fk=(model,nullable=false)=>({type:S.INTEGER,allowNull:nullable,references:{model,key:'id'},onDelete:'RESTRICT',onUpdate:'RESTRICT'})
 await q.createTable('ExpenseEvents',{id:{type:S.INTEGER,primaryKey:true,autoIncrement:true,allowNull:false},ExpenseObligationId:fk('ExpenseObligations'),actorId:fk('Users'),kind:{type:S.STRING(20),allowNull:false},amount:{type:S.INTEGER.UNSIGNED,allowNull:true},cashOn:{type:S.DATEONLY,allowNull:true},paymentMethod:{type:S.STRING(8),allowNull:true},sourceEventId:{type:S.INTEGER,allowNull:true},correctsEventId:{type:S.INTEGER,allowNull:true},reason:{type:S.STRING(255),allowNull:false},requestKey:{type:S.CHAR(36),allowNull:false},requestDigest:{type:S.CHAR(64),allowNull:false},recordedAt:{type:S.DATE(3),allowNull:false}},{engine:'InnoDB'})
 for(const field of ['sourceEventId','correctsEventId'])await q.addConstraint('ExpenseEvents',{fields:[field],type:'foreign key',references:{table:'ExpenseEvents',field:'id'},onDelete:'RESTRICT',onUpdate:'RESTRICT',name:`fk_expense_${field}`})
 await q.addIndex('ExpenseEvents',['requestKey'],{unique:true,name:'uq_expense_event_request'})
 await q.addIndex('ExpenseEvents',['correctsEventId'],{unique:true,name:'uq_expense_event_correction'})
 await q.addIndex('ExpenseEvents',['ExpenseObligationId','id'],{name:'ix_expense_events_obligation'})
 await q.addIndex('ExpenseEvents',['cashOn'],{name:'ix_expense_events_cash_date'})
},async down(){throw Error('Expense ledger is permanent.')}}
