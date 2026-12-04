'use strict'
// Existing verified statements were already visible to their owners. Preserve that
// visibility without inventing a historical publication date or actor. Two DDL
// steps are intentionally restartable: MySQL commits DDL implicitly.
module.exports={async up(q,S){
 const field=defaultValue=>({type:S.ENUM('legacy','pending','published'),allowNull:false,defaultValue})
 const columns=await q.describeTable('PayrollStatements')
 if(!columns.publicationStatus)await q.addColumn('PayrollStatements','publicationStatus',field('legacy'))
 await q.changeColumn('PayrollStatements','publicationStatus',field('pending'))
},async down(){throw Error('Payroll publication history must be preserved; restore a verified backup for rollback.') }}
