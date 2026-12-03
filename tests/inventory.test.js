const test=require('node:test'),assert=require('node:assert/strict')
const {createInventoryService}=require('../services/inventoryService')
const {movement,metadata,MAX}=require('../services/inventoryRules')
const admin={id:1,isAdmin:true,isActive:true,sessionVersion:1},teacher={id:2,isAdmin:false,isActive:true,sessionVersion:1}
function fixture(){
 let state={courses:[{id:1,TeacherId:2,isActive:true},{id:2,TeacherId:3,isActive:true},{id:3,TeacherId:2,isActive:false}],items:[],movements:[],audits:[],users:[admin,teacher],teachers:[{id:2,UserId:2}],transfers:[]}
 const calls=[];let failMovementAt=null
 const match=(r,q)=>Object.entries(q.where||{}).every(([k,v])=>Array.isArray(v)?v.includes(r[k]):r[k]===v)
 const model=(key)=>({
  findOne:async q=>{calls.push([key,'findOne',q]);return wrap(state[key].find(r=>match(r,q)),key,q.raw)},
  findByPk:async (id,q)=>{calls.push([key,'findByPk',id]);return wrap(state[key].find(r=>r.id===id),key,q?.raw)},
  findAll:async q=>state[key].filter(r=>match(r,q)).map(r=>structuredClone(r)),
  findAndCountAll:async q=>{const rows=state[key].filter(r=>match(r,q));return {rows:structuredClone(rows),count:rows.length}},
  create:async (v,q)=>{assert.ok(q.transaction);if(key==='movements'&&failMovementAt===state.movements.length)throw Error('injected movement failure');const row={id:Math.max(0,...state[key].map(r=>r.id))+1,...structuredClone(v)};state[key].push(row);return wrap(row,key)}
 })
 function wrap(r,key,raw){if(!r)return null;if(raw)return structuredClone(r);return Object.assign(Object.create(r),{get:()=>structuredClone(r),update:async(v,q)=>{assert.ok(q.transaction);Object.assign(r,v);return wrap(r,key)},destroy:async q=>{assert.ok(q.transaction);state[key]=state[key].filter(x=>x!==r)}})}
 const db={sequelize:{query:async()=>{calls.push(['schedule-lock']);return [[{id:1}]]},transaction:async arg=>{const snapshot=structuredClone(state);const tx={LOCK:{UPDATE:'UPDATE'},commit:async()=>{},rollback:async()=>{state=snapshot}};return typeof arg==='function'?arg(tx):tx}},User:model('users'),Teacher:model('teachers'),Course:model('courses'),CourseInventory:model('items'),InventoryMovement:model('movements'),AuditLog:model('audits'),InventoryTransfer:model('transfers')}
 return {db,service:createInventoryService(db),get state(){return state},calls,failAt:n=>{failMovementAt=n}}
}
const newItem=(quantity='5',name='講義',unit='本')=>({name,unit,quantity,reason:'初始盤點'})
const change=(version,kind,amount)=>({action:'move',version:String(version),kind,amount:String(amount),reason:'確認異動'})
test('integer stock rules reject negatives, overflow, invalid kinds and normalize same-class name',()=>{
 assert.deepEqual(movement(4,'count',2),{delta:-2,balanceAfter:2});assert.deepEqual(movement(4,'return',2),{delta:2,balanceAfter:6});assert.equal(movement(4,'out',5),null);assert.equal(movement(MAX,'in',1),null);assert.equal(movement(4,'in',0),null);assert.equal(movement(4,'initial',1),null);assert.equal(metadata({name:' Ａ ',unit:'本'}).nameKey,'a')
})
test('initial ledger, per-course uniqueness, nonnegative balance, stale forms, immutable snapshots and closure',async()=>{
 const f=fixture(),s=f.service;assert.equal((await s.create(admin,1,newItem())).ok,true);assert.equal(f.state.movements[0].kind,'initial');assert.equal((await s.create(admin,1,newItem())).code,'DUPLICATE');assert.equal((await s.create(admin,2,newItem())).ok,true);assert.equal((await s.create(admin,3,newItem())).code,'CLOSED');assert.equal((await s.edit(admin,1,1,change(1,'out',6))).code,'INVALID_BALANCE');assert.equal((await s.edit(admin,1,1,change(1,'out',2))).ok,true);assert.equal((await s.edit(admin,1,1,change(1,'in',2))).code,'STALE');assert.equal(f.state.items[0].quantity,3);assert.equal(f.state.movements.filter(r=>r.CourseInventoryId===1).reduce((a,r)=>a+r.delta,0),3)
 assert.equal((await s.edit(admin,1,1,{action:'rename',version:'2',name:'新名稱',unit:'本',reason:'改名'})).code,'HISTORY');assert.equal((await s.edit(admin,1,1,{action:'typo',version:'2',name:'講義甲',unit:'本',reason:'錯字'})).ok,true);assert.equal(f.state.movements[0].name,'講義');assert.equal((await s.edit(admin,1,1,{action:'disable',version:'3',reason:'停用'})).code,'NONZERO');assert.equal((await s.edit(admin,1,1,change(3,'count',0))).ok,true);assert.equal((await s.edit(admin,1,1,{action:'delete',version:'4',reason:'刪除'})).code,'HISTORY');assert.equal((await s.edit(admin,1,1,{action:'disable',version:'4',reason:'停用'})).ok,true);assert.equal((await s.edit(admin,1,1,change(5,'in',1))).code,'INACTIVE')
})
test('teacher can only read owned classes, never write; closed classes and mismatched item id protected',async()=>{
 const f=fixture(),s=f.service;await s.create(admin,1,newItem());await s.create(admin,2,newItem());assert.deepEqual((await s.courses(teacher)).map(c=>c.id),[1,3]);assert.equal((await s.read(teacher,1,1)).canManage,false);assert.equal(await s.read(teacher,2),null);assert.equal(await s.read(teacher,1,2),null);assert.equal((await s.edit(teacher,1,1,change(1,'out',1))).code,'FORBIDDEN');assert.equal((await s.create({...admin,sessionVersion:2},1,newItem())).code,'FORBIDDEN');assert.equal((await s.read(admin,3)).canManage,false)
})
test('zero unused item may be removed; failed initial ledger rolls back master record',async()=>{
 const f=fixture(),s=f.service;await s.create(admin,1,newItem('0'));assert.equal((await s.edit(admin,1,1,{action:'delete',version:'0',reason:'取消未使用'})).ok,true);assert.equal(f.state.items.length,0);f.failAt(0);await assert.rejects(s.create(admin,1,newItem()),/injected/);assert.equal(f.state.items.length,0)
})
module.exports={fixture,admin,teacher,newItem,change}
test('audited correction adds a linked reversal, blocks duplicates and keeps old rows immutable',async()=>{
 const f=fixture(),s=f.service;await s.create(admin,1,newItem());await s.edit(admin,1,1,change(1,'out',2));const original=structuredClone(f.state.movements[1]);const correct=(version,movementId)=>({action:'correct',version:String(version),movementId:String(movementId),reason:'核對原單據錯誤'})
 assert.equal((await s.edit(admin,1,1,correct(2,2))).ok,true);assert.equal(f.state.items[0].quantity,5);assert.deepEqual(f.state.movements[1],original);assert.equal(f.state.movements[2].CorrectsMovementId,2);assert.equal(f.state.movements[2].delta,2);assert.equal((await s.edit(admin,1,1,correct(3,2))).code,'ALREADY_CORRECTED');assert.equal((await s.edit(admin,1,1,correct(3,3))).code,'CORRECTION_UNAVAILABLE');assert.equal((await s.read(admin,1,1)).movements.find(r=>r.id===2).corrected,true)
})
test('correction rejects wrong item and negative balance, does not mutate original',async()=>{
 const f=fixture(),s=f.service;await s.create(admin,1,newItem());await s.create(admin,2,newItem());await s.edit(admin,1,1,change(1,'out',3));const before=structuredClone(f.state);const correct=(movementId)=>({action:'correct',version:'2',movementId:String(movementId),reason:'更正'})
 assert.equal((await s.edit(admin,1,1,correct(2))).code,'CORRECTION_UNAVAILABLE');assert.equal((await s.edit(admin,1,1,correct(1))).code,'INVALID_BALANCE');assert.deepEqual(f.state,before)
})
const key='a1234567-1234-4123-8123-123456789abc'
const transferBody=(extra={})=>({destination:'2:2:1',version:'1',amount:'3',reason:'教材調度',requestKey:key,...extra})
test('inter-course transfer uses both ledgers, ordered course/item locks, and exact idempotent replay',async()=>{
 const f=fixture(),s=f.service;await s.create(admin,1,newItem());await s.create(admin,2,newItem());const options=await s.transferOptions(admin,1,1);assert.equal(options.destinations[0].value,'2:2:1');assert.equal(await s.transferOptions(teacher,1,1),null);f.calls.length=0
 const first=await s.transfer(admin,1,1,transferBody());assert.equal(first.ok,true);assert.deepEqual(f.state.items.map(i=>i.quantity),[2,8]);assert.equal(f.state.movements[2].InventoryTransferId,first.id);assert.equal(f.state.movements[3].InventoryTransferId,first.id);assert.equal(f.state.movements[2].delta+f.state.movements[3].delta,0);assert.deepEqual(f.calls.filter(c=>c[0]==='courses'&&c[1]==='findByPk').map(c=>c[2]),[1,2]);assert.deepEqual(f.calls.filter(c=>c[0]==='items'&&c[1]==='findOne').map(c=>c[2].where.id),[1,2]);assert.equal(f.calls[0][0],'schedule-lock');assert.equal((await s.transfer(admin,1,1,transferBody())).replayed,true);assert.equal(f.state.movements.length,4);assert.equal((await s.transfer(admin,1,1,transferBody({amount:'2'}))).code,'REQUEST_CONFLICT');assert.equal((await s.edit(admin,1,1,{action:'correct',version:'2',movementId:'3',reason:'錯誤'})).code,'CORRECTION_UNAVAILABLE')
})
test('failed second transfer movement rolls back both balances and transfer evidence',async()=>{
 const f=fixture(),s=f.service;await s.create(admin,1,newItem());await s.create(admin,2,newItem());const before=structuredClone(f.state);f.failAt(3);await assert.rejects(s.transfer(admin,1,1,transferBody()),/injected/);assert.deepEqual(f.state,before)
})
test('transfer rejects incompatible units, invalid scope, stale versions, insufficient balance and closed class',async()=>{
 const f=fixture(),s=f.service;await s.create(admin,1,newItem());await s.create(admin,2,newItem('5','教材','張'));assert.equal((await s.transfer(admin,1,1,transferBody())).code,'UNIT_MISMATCH');assert.equal((await s.transfer(admin,1,1,transferBody({destination:'2:2:0'}))).code,'STALE');assert.equal((await s.transfer(teacher,1,1,transferBody())).code,'FORBIDDEN');assert.equal((await s.transfer(admin,1,1,transferBody({destination:'1:2:1'}))).code,'INVALID');assert.equal((await s.transfer(admin,1,1,transferBody({destination:'3:2:1'}))).code,'CLOSED');await s.create(admin,2,newItem('0','另一本','本'));assert.equal((await s.transfer(admin,1,1,transferBody({destination:'2:3:0',amount:'6'}))).code,'INVALID_BALANCE');assert.equal(f.state.transfers.length,0)
})
test('reverse-direction transfer locks classes and inventory ids in ascending order',async()=>{
 const f=fixture(),s=f.service;await s.create(admin,2,newItem());await s.create(admin,1,newItem());f.calls.length=0;assert.equal((await s.transfer(admin,2,1,transferBody({destination:'1:2:1'}))).ok,true);assert.deepEqual(f.calls.filter(c=>c[0]==='courses'&&c[1]==='findByPk').map(c=>c[2]),[1,2]);assert.deepEqual(f.calls.filter(c=>c[0]==='items'&&c[1]==='findOne').map(c=>c[2].where.id),[1,2])
})
test('optional safety stock treats zero as a real threshold, ignores disabled items and clears after replenishment',async()=>{
 const {safetyStock,lowStock}=require('../services/inventoryRules');assert.equal(safetyStock(''),null);assert.equal(safetyStock(undefined),null);assert.equal(safetyStock('0'),0);assert.ok(Number.isNaN(safetyStock('-1')));assert.ok(Number.isNaN(safetyStock('1.2')))
 const f=fixture(),s=f.service;await s.create(admin,1,{...newItem('0'),safetyStock:'0'});assert.equal((await s.read(admin,1,1)).item.low,true);assert.equal((await s.edit(admin,1,1,change(0,'in',1))).ok,true);assert.equal((await s.read(admin,1,1)).item.low,false);assert.equal((await s.edit(admin,1,1,{action:'safety_stock',version:'1',safetyStock:'1',reason:'安全庫存'})).ok,true);assert.equal((await s.read(admin,1)).items[0].low,true);assert.equal((await s.edit(admin,1,1,{action:'safety_stock',version:'2',safetyStock:'',reason:'取消門檻'})).ok,true);assert.equal((await s.read(admin,1,1)).item.low,false);assert.equal(lowStock({isActive:false,safetyStock:0,quantity:0}),false);assert.equal((await s.create(admin,1,{...newItem('0','另一份'),safetyStock:'-1'})).code,'INVALID')
})
test('low-stock reminders use current active classes/items, include equality and are admin-only',async()=>{
 const f=fixture(),calls=[];f.db.sequelize.query=async(sql,q)=>{calls.push(sql);assert.ok(q.transaction);return [sql.startsWith('SELECT COUNT')?[{total:1}]:[{id:1,CourseId:1,safetyStock:0,quantity:0}]]};const s=createInventoryService(f.db);assert.equal(await s.reminders(teacher),null);assert.equal(await s.reminders({...admin,sessionVersion:2}),null);assert.equal(calls.length,0);assert.equal((await s.reminders(admin)).total,1);assert.equal(calls.length,2);for(const sql of calls){assert.match(sql,/c\.isActive=1 AND i\.isActive=1/);assert.match(sql,/i\.safetyStock IS NOT NULL AND i\.quantity<=i\.safetyStock/)}assert.match(calls[1],/LIMIT 20/)
})

test('inventory scope matches overview and direct details for admin, owner and unrelated teacher',async()=>{
 const f=fixture(),s=f.service
 await s.create(admin,1,newItem());await s.create(admin,2,newItem())
 assert.deepEqual((await s.courses(admin)).map(c=>c.id),[1,2,3])
 assert.deepEqual((await s.courses(teacher)).map(c=>c.id),[1,3])
 for(const actor of [admin,teacher]){
  const visible=new Set((await s.courses(actor)).map(c=>c.id))
  for(const id of [1,2,3])assert.equal(Boolean(await s.read(actor,id)),visible.has(id))
 }
 assert.equal((await s.read(admin,2,2)).canManage,true)
 const own=await s.read(teacher,1,1)
 assert.equal(own.canManage,false);assert.equal(own.movements.length,1);assert.equal(own.movements[0].canCorrect,false)
 assert.equal(await s.read(teacher,2,2),null)
 assert.equal(await s.read(admin,1,2),null)
 assert.equal((await s.read(admin,3)).canManage,false)
 assert.equal((await s.create(teacher,1,newItem())).code,'FORBIDDEN')
 assert.equal(await s.transferOptions(teacher,1,1),null)
})
test('inventory authorization uses current database role, assignment and enabled session',async()=>{
 const f=fixture(),s=f.service
 // Role claimed in request never expands current database read scope.
 assert.deepEqual((await s.courses({...teacher,isAdmin:true})).map(c=>c.id),[1,3])
 assert.deepEqual(await s.courses({...teacher,sessionVersion:0}),[])
 assert.equal(await s.read({...teacher,sessionVersion:2},1),null)
 f.state.courses[0].TeacherId=3
 assert.deepEqual((await s.courses(teacher)).map(c=>c.id),[3]);assert.equal(await s.read(teacher,1),null)
 f.state.teachers.push({id:4,UserId:2})
 assert.deepEqual(await s.courses(teacher),[]);assert.equal(await s.read(teacher,3),null)
 f.state.teachers.pop()
 f.state.users=f.state.users.map(u=>u.id===teacher.id?{...u,isActive:false}:u)
 assert.deepEqual(await s.courses(teacher),[]);assert.equal(await s.read(teacher,3),null)
})
