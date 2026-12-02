const test=require('node:test'),assert=require('node:assert/strict')
const r=require('../services/expenseRules')
test('expense obligations distinguish unknown amount, zero and invalid fields',()=>{
 const b={name:'租金',amount:'',leadDays:'7',reason:'設定',billingMonth:'2026-12',dueOn:'2027-01-01'}
 assert.equal(r.onceFields(b).amount,null);assert.equal(r.onceFields({...b,amount:'0'}).amount,0);assert.equal(r.onceFields({...b,amount:'-1'}),null);assert.equal(r.onceFields({...b,dueOn:'2026-02-30'}),null);assert.equal(r.onceFields({...b,amount:undefined}),null)
})
test('effective configuration does not use future versions and due dates clip to month end',()=>{
 const versions=[{effectiveMonth:'2026-01',isActive:true},{effectiveMonth:'2026-03',isActive:false}]
 assert.equal(r.effectiveVersion(versions,'2026-02'),versions[0]);assert.equal(r.effectiveVersion(versions,'2026-04'),versions[1]);assert.equal(r.dueOn('2024-02',31),'2024-02-29');assert.equal(r.dueOn('2026-02',31),'2026-02-28')
})
const {planMonths,createExpenseGenerationService}=require('../services/expenseGenerationService')
const v={ExpenseTemplateId:1,id:1,effectiveMonth:'2024-01',name:'水電',amount:null,dueDay:31,leadDays:5,isActive:true}
test('catch-up preserves historical versions, skips disabled months and resumes',()=>{
 const versions=[v,{...v,id:2,effectiveMonth:'2024-03',isActive:false},{...v,id:3,effectiveMonth:'2024-05',amount:120}]
 const a=planMonths(versions,null,'2024-06',3),b=planMonths(versions,a.generatedThrough,'2024-06')
 assert.deepEqual(a.rows.map(r=>[r.billingMonth,r.amount,r.dueOn]),[['2024-01',null,'2024-01-31'],['2024-02',null,'2024-02-29']]);assert.equal(a.generatedThrough,'2024-03');assert.deepEqual(b.rows.map(r=>[r.billingMonth,r.ExpenseVersionId,r.amount]),[['2024-05',3,120],['2024-06',3,120]]);assert.deepEqual(planMonths(versions,b.generatedThrough,'2024-06').rows,[])
})
test('generator uses existing rows without overwrite and advances cursor transactionally',async()=>{
 const rows=[{ExpenseTemplateId:1,ExpenseVersionId:1,billingMonth:'2024-01',amount:700}],t={generatedThrough:null,async update(f){Object.assign(this,f)}}
 const tx={LOCK:{UPDATE:'update'},async commit(){},async rollback(){}}
 const db={sequelize:{async transaction(){return tx}},ExpenseTemplate:{async findByPk(){return t}},ExpenseVersion:{async findAll(){return [v]}},ExpenseObligation:{async findOne({where}){return rows.find(r=>r.billingMonth===where.billingMonth)},async create(r){rows.push(r)}}}
 const s=createExpenseGenerationService(db,()=>new Date('2024-02-15T00:00:00Z'))
 assert.equal((await s.generate(1)).created,1);assert.equal(t.generatedThrough,'2024-02');assert.equal(rows[0].amount,700);assert.equal((await s.generate(1)).created,0);assert.equal(rows.length,2)
})
