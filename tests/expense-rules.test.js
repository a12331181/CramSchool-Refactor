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
