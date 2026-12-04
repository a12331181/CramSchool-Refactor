const test=require('node:test'),assert=require('node:assert/strict')
const {parseProposal,effectiveDay,proposalText}=require('../utils/clockCorrection')
const {createClockCorrectionService}=require('../services/clockCorrectionService')
const day='2026-12-01',proposal='clock_in 14:00\nbreak_start 17:00\nbreak_end 17:30\nclock_out 20:00'
const raw=[{id:1,kind:'clock_in',occurredAt:'2026-12-01T06:00:00Z'}]
test('proposal requires complete ordered same-day actual events',()=>{
  assert.equal(parseProposal(proposal,day).length,4)
  for(const bad of ['','clock_in 14:00','clock_in 14:00\nclock_out 13:00','clock_in 14:00\nclock_out 24:01','clock_in 14:00\nclock_out 14:00'])assert.equal(parseProposal(bad,day),null)
})
test('pending and rejected do not affect raw; approved version overlays without mutation',()=>{
  const c={id:2,status:'pending',proposedEvents:parseProposal(proposal,day),basis:effectiveDay(raw,[],day).basis}
  assert.equal(effectiveDay(raw,[c],day).analysis.durationMs,null)
  assert.equal(effectiveDay(raw,[{...c,status:'rejected'}],day).analysis.durationMs,null)
  const approved=effectiveDay(raw,[{...c,status:'approved'}],day);assert.equal(approved.analysis.durationMs,330*60000);assert.notEqual(approved.basis,effectiveDay(raw,[],day).basis);assert.equal(raw.length,1)
})
function fixture({admin=false,owner=2,corrections=[],version=1,auditFails=false}={}){
  const calls=[],tx={LOCK:{UPDATE:'UPDATE'},commit:async()=>calls.push('commit'),rollback:async()=>calls.push('rollback')}
  const service=createClockCorrectionService({now:()=>new Date('2026-12-02T01:00:00Z'),sequelize:{transaction:async()=>tx,query:async()=>[[{id:1}]]},User:{findByPk:async()=>({isActive:true,isAdmin:admin,sessionVersion:version})},Teacher:{findByPk:async()=>({id:3,UserId:owner})},TeacherClockEvent:{findAll:async()=>raw},TeacherClockCorrection:{findAll:async()=>corrections,create:async(v,o)=>{assert.equal(o.transaction,tx);calls.push(v);return{id:9}},findByPk:async()=>({update:async v=>calls.push(v)})},AuditLog:{create:async(v)=>{calls.push(v);if(auditFails)throw Error('audit')}}})
  const input={teacherId:3,actor:{id:2,sessionVersion:1},day,proposal,reason:'forgot',basis:effectiveDay(raw,corrections,day).basis}
  return {calls,service,input}
}
test('teacher submission pending, admin direct approved, teacher cannot approve or act for another',async()=>{
  const f=fixture();assert.equal((await f.service.submit(f.input)).ok,true);assert.equal(f.calls[0].status,'pending');assert.equal((await f.service.submit({...f.input,direct:true})).code,'FORBIDDEN')
  const a=fixture({admin:true,owner:7});assert.equal((await a.service.submit({...a.input,direct:true})).ok,true);assert.equal(a.calls[0].status,'approved');assert.equal(a.calls[0].reviewedBy,2)
  const b=fixture({owner:8});assert.equal((await b.service.submit(b.input)).code,'FORBIDDEN')
})
test('stale basis, duplicate pending, today and stale session rejected',async()=>{
  const f=fixture();assert.equal((await f.service.submit({...f.input,basis:'a'.repeat(64)})).code,'CORRECTION_STALE');assert.equal((await f.service.submit({...f.input,day:'2026-12-02'})).code,'INVALID_CORRECTION')
  const p=fixture({corrections:[{id:7,status:'pending'}]});assert.equal((await p.service.submit(p.input)).code,'CORRECTION_PENDING');const v=fixture({version:2});assert.equal((await v.service.submit(v.input)).code,'FORBIDDEN')
})
test('admin review one pending version, stale approval blocked but reject permitted',async()=>{
  const pending={id:4,status:'pending',basis:effectiveDay(raw,[],day).basis};const f=fixture({admin:true,owner:7,corrections:[pending]});assert.equal((await f.service.review({...f.input,correctionId:4,decision:'approved'})).ok,true);assert.equal(f.calls[0].status,'approved')
  const s=fixture({admin:true,owner:7,corrections:[{...pending,basis:'a'.repeat(64)}]});assert.equal((await s.service.review({...s.input,correctionId:4,decision:'approved'})).code,'CORRECTION_STALE');assert.equal((await s.service.review({...s.input,correctionId:4,decision:'rejected'})).ok,true)
})
test('audit failure rolls back correction',async()=>{const f=fixture({auditFails:true});await assert.rejects(f.service.submit(f.input),/audit/);assert.equal(f.calls.at(-1),'rollback')})

test('unchanged events keep seconds and milliseconds; later raw evidence invalidates an approved overlay',()=>{
  const originals=[{id:1,kind:'clock_in',occurredAt:'2026-12-01T06:00:12.123Z'},{id:2,kind:'clock_out',occurredAt:'2026-12-01T12:00:33.456Z'}]
  const proposed=parseProposal(proposalText(originals),day);assert.deepEqual(proposed,originals.map(({kind,occurredAt})=>({kind,occurredAt})))
  const correction={id:8,status:'approved',basis:effectiveDay(originals,[],day).basis,proposedEvents:proposed};assert.equal(effectiveDay(originals,[correction],day).analysis.complete,true)
  const changed=[...originals,{id:3,kind:'clock_in',occurredAt:'2026-12-01T12:01:00.000Z'}];const result=effectiveDay(changed,[correction],day);assert.equal(result.analysis.complete,false);assert.equal(result.analysis.durationMs,null);assert.ok(result.analysis.issues.some(i=>i.code==='CORRECTION_SOURCE_CHANGED'))
})

test('admin cannot directly approve own correction or review own pending application',async()=>{const pending={id:4,status:'pending',basis:effectiveDay(raw,[],day).basis};const f=fixture({admin:true,corrections:[pending]});assert.equal((await f.service.review({...f.input,correctionId:4,decision:'approved'})).code,'SELF_REVIEW');assert.equal((await f.service.submit({...f.input,direct:true})).code,'SELF_REVIEW');assert.equal(f.calls.some(c=>c.status==='approved'),false)})
