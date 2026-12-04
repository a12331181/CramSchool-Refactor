const test = require('node:test')
const assert = require('node:assert/strict')
const { analyzeEvents } = require('../utils/teacherClock')
const { createTeacherClockService } = require('../services/teacherClockService')
const day = '2026-12-01'
const e = (kind, time) => ({ kind, occurredAt: `${day}T${time}:00+08:00` })
test('actual breaks, multiple work segments and exact duration', () => {
  const r = analyzeEvents([e('clock_in','14:10'),e('break_start','17:55'),e('break_end','18:25'),e('clock_out','20:15')], day)
  assert.equal(r.complete,true); assert.equal(r.durationMs,335*60000); assert.equal(r.intervals.length,2)
})
test('missing, out of order, duplicate and cross-midnight never infer work or absence', () => {
  for (const events of [[],[e('clock_in','14:10')],[e('clock_out','20:00')],[e('clock_in','14:00'),e('clock_in','14:01'),e('clock_out','20:00')],[e('clock_in','14:00'),{kind:'clock_out',occurredAt:'2026-12-02T00:01:00+08:00'}]]) {
    const r=analyzeEvents(events,day); assert.equal(r.complete,false); assert.equal(r.durationMs,null); assert.deepEqual(r.intervals,[])
  }
})
function fixture({ enabled=true, version=1, status=1, prior=null, events=[], owner=2, shift=null, policies=[{effectiveOn:day,mode:'fixed'}] }={}) {
  const writes=[], tx={LOCK:{UPDATE:'UPDATE'},commit:async()=>writes.push('commit'),rollback:async()=>writes.push('rollback')}
  const service=createTeacherClockService({now:()=>new Date('2026-12-01T06:10:00Z'),sequelize:{transaction:async()=>tx,query:async()=>[[{id:1}]]},User:{findByPk:async()=>({isActive:enabled,sessionVersion:version})},Teacher:{findOne:async()=>({id:3,status}),findByPk:async()=>({id:3,UserId:owner,status})},TeacherClockEvent:{findOne:async()=>prior,findAll:async()=>events,create:async(v,o)=>{assert.equal(o.transaction,tx);writes.push(v);return{id:9}}},TeacherShift:{findOne:async()=>shift},TeacherWorkPolicy:{findAll:async()=>policies}})
  return {writes,service,run:overrides=>service.clock({actor:{id:2,sessionVersion:1},kind:'clock_in',requestKey:'01234567-1234-4123-8123-0123456789ab',...overrides})}
}
test('server timestamp, no shift flag, invalid sequence still saved', async()=>{
  const f=fixture();assert.equal((await f.run({kind:'clock_out'})).ok,true);assert.deepEqual(f.writes[0].flags,['INVALID_SEQUENCE','NO_PLANNED_SHIFT']);assert.equal(f.writes[0].occurredAt.toISOString(),'2026-12-01T06:10:00.000Z');assert.equal(f.writes[0].TeacherId,3)
})
test('replay returns existing event, different kind rejected',async()=>{
  const f=fixture({prior:{id:5,kind:'clock_in',workDate:day}});assert.deepEqual(await f.run(),{ok:true,id:5,day,replay:true});assert.equal((await f.run({kind:'clock_out'})).code,'KEY_CONFLICT');assert.deepEqual(f.writes,['commit','rollback'])
})
test('disabled, stale, nonactive and malformed key fail closed',async()=>{
  for(const f of [fixture({enabled:false}),fixture({version:2}),fixture({status:2})]) {assert.equal((await f.run()).code,'FORBIDDEN');assert.deepEqual(f.writes,['rollback'])}
  assert.equal((await fixture().run({requestKey:'bad'})).code,'INVALID_CLOCK')
})
test('only own or active admin may read; outside planned shift retained',async()=>{
  const f=fixture({owner:4,shift:{segments:[{start:900,end:1000,breaks:[]}]}});assert.equal(await f.service.list(3,day,{id:2,isActive:true}),null);assert.ok(await f.service.list(3,day,{id:2,isActive:true,isAdmin:true}));assert.ok((await f.run()).flags.includes('OUTSIDE_SHIFT'))
})

test('both clock URLs share the same policy gate; historical records remain readable',async()=>{
  for(const policies of [[],[{effectiveOn:'2026-12-02',mode:'fixed'}],[{effectiveOn:day,mode:'teaching_only'}]]) {
    const f=fixture({owner:2,policies});assert.equal((await f.run()).code,'CLOCK_POLICY_REQUIRED');assert.deepEqual(f.writes,['rollback']);assert.equal((await f.service.list(3,day,{id:2,isActive:true})).canClock,false)
  }
  const f=fixture({owner:2,policies:[{effectiveOn:day,mode:'flexible'},{effectiveOn:'2026-12-02',mode:'teaching_only'}]});assert.equal((await f.service.list(3,day,{id:2,isActive:true})).canClock,true);assert.equal((await f.run()).ok,true)
  const replay=fixture({policies:[],prior:{id:5,kind:'clock_in',workDate:day}});assert.equal((await replay.run()).replay,true)
})
