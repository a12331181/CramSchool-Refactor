const test=require('node:test'),assert=require('node:assert/strict')
const {buildMonth}=require('../utils/monthlyTeacherAttendance')
const {parseProposal,effectiveDay}=require('../utils/clockCorrection')
const {createTeacherAttendanceReviewService}=require('../services/teacherAttendanceReviewService')
const {parseTaipeiDateTime:time}=require('../utils/date')
const day='2026-11-01',month='2026-11',today='2026-12-01'
const policy={id:1,effectiveOn:day,mode:'flexible',lateTolerance:0,earlyTolerance:0}
const segments=[{start:840,end:1200,breaks:[{start:1020,end:1050}]}]
const shift={id:2,workDate:day,TeacherWorkPolicyId:1,version:0,segments}
const event=(id,kind,t,flags=[])=>({id,kind,workDate:day,occurredAt:time(`${day}T${t}`),flags})
const raw=[event(1,'clock_in','14:10'),event(2,'break_start','17:55'),event(3,'break_end','18:25'),event(4,'clock_out','20:15')]
const base={month,today,policies:[policy],shifts:[shift],events:[],corrections:[],leaves:[],sessions:[]}
const row=extra=>buildMonth({...base,...extra}).snapshot.days[0]
test('missing planned clock remains unknown actual minutes; empty planned days not automatic absence',()=>{
 const data=buildMonth(base);assert.equal(data.snapshot.days[0].state,'missing_clock');assert.equal(data.snapshot.days[0].durationMs,null);assert.ok(data.snapshot.days[0].issues.includes('MISSING_CLOCK'));assert.equal(data.snapshot.days[1].state,'not_planned');assert.equal(data.snapshot.issueDays,1)
})
test('actual intervals use actual rest, not scheduled rest; late and outside only reminders',()=>{
 const r=row({events:raw});assert.equal(r.state,'paired');assert.equal(r.durationMs,335*60000);assert.ok(r.reminders.includes('LATE'));assert.ok(r.reminders.includes('OUTSIDE_PLANNED_WORK'));assert.equal(r.issues.length,0)
 const tolerated=row({events:raw,policies:[{...policy,lateTolerance:10}]});assert.ok(!tolerated.reminders.includes('LATE'))
})
test('recorded anomalies remain unresolved even if timestamp sorting would appear valid; approved correction overlays',()=>{
 const events=[event(1,'clock_in','14:00',['INVALID_SEQUENCE']),event(2,'clock_out','20:00')]
 assert.equal(row({events}).durationMs,null)
 const corrections=[{id:8,workDate:day,status:'approved',basis:effectiveDay(events,[],day).basis,proposedEvents:parseProposal('clock_in 14:00\nclock_out 20:00',day)}];const r=row({events,corrections});assert.equal(r.durationMs,360*60000);assert.equal(r.correctionId,8);assert.equal(r.raw.length,2)
})
test('full approved leave accounts for planned time but is not work or absence; partial and overlap remain issues',()=>{
 const leave={id:3,version:1,status:'approved',startAt:time(`${day}T14:00`),endAt:time(`${day}T20:00`)}
 assert.equal(row({leaves:[leave]}).state,'approved_leave');assert.equal(row({leaves:[leave]}).durationMs,null)
 assert.equal(row({leaves:[{...leave,endAt:time(`${day}T15:00`)}]}).state,'missing_clock')
 assert.ok(row({events:raw,leaves:[leave]}).issues.includes('LEAVE_WORK_OVERLAP'))
 assert.ok(row({leaves:[leave],sessions:[{...leave,id:6,status:'scheduled'}]}).issues.includes('LEAVE_SESSION_CONFLICT'))
})
test('pending correction or leave blocks final review and future dates are not missing',()=>{
 const corrections=[{id:8,workDate:day,status:'pending'}],leaves=[{id:2,version:0,status:'pending',startAt:time(`${day}T14:00`),endAt:time(`${day}T15:00`)}]
 assert.ok(row({events:raw,corrections,leaves}).issues.includes('CORRECTION_PENDING'));assert.ok(row({events:raw,corrections,leaves}).issues.includes('LEAVE_PENDING'))
 assert.equal(row({today:day}).state,'not_closed');assert.equal(buildMonth({...base,today:day}).closed,false)
})
test('source digest changes for corrections, leave and shifts without rewriting saved snapshot',()=>{
 const original=buildMonth(base);for(const override of [{events:raw},{shifts:[{...shift,version:1}]},{corrections:[{id:1,workDate:day,status:'pending'}]},{leaves:[{id:2,version:0,status:'pending',startAt:time(`${day}T14:00`),endAt:time(`${day}T15:00`)}]}])assert.notEqual(buildMonth({...base,...override}).sourceDigest,original.sourceDigest)
 assert.equal(original.snapshot.days[0].durationMs,null)
})
function fixture({admin=true,history=[],events=[],auditFails=false}={}){
 const calls=[],tx={LOCK:{UPDATE:'UPDATE'},commit:async()=>calls.push('commit'),rollback:async()=>calls.push('rollback')}
 const model=rows=>({findAll:async()=>rows})
 const service=createTeacherAttendanceReviewService({now:()=>new Date('2026-12-01T00:00:00Z'),sequelize:{transaction:async()=>tx,query:async()=>[[{id:1}]]},User:{findByPk:async()=>({isActive:true,isAdmin:admin,sessionVersion:1})},Teacher:{findByPk:async()=>({id:3,UserId:2,name:'teacher'}),findAll:async()=>[{id:3,name:'teacher'}]},TeacherWorkPolicy:model([policy]),TeacherShift:model([shift]),TeacherClockEvent:model(events),TeacherClockCorrection:model([]),TeacherLeaveRequest:model([]),Calendar:model([]),TeacherAttendanceReview:{...model(history),create:async(v,o)=>{assert.equal(o.transaction,tx);calls.push(v);return{id:9}}},AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);calls.push(v);if(auditFails)throw Error('audit')}},Op:{between:Symbol(),lte:Symbol(),lt:Symbol(),gt:Symbol(),in:Symbol()}})
 return {calls,service,run:async extra=>{const data=await service.readMonth(3,month);return service.review({teacherId:3,month,actor:{id:2,sessionVersion:1},basis:data.sourceDigest,expectedId:data.latest?.id??0,reason:'reviewed sources',...extra})}}
}
test('review snapshot retains unresolved days and is not automatic payroll approval',async()=>{
 const f=fixture();assert.equal((await f.run()).status,'reviewed_with_issues');assert.equal(f.calls[0].snapshot.days[0].durationMs,null);assert.equal(f.calls[0].revision,1);assert.equal(f.calls.at(-1),'commit')
 const g=fixture({events:raw});assert.equal((await g.run()).status,'reviewed');assert.equal(g.calls[0].snapshot.pairedDurationMs,335*60000)
})
test('stale source or version rejected, historical snapshot preserved and new revision created',async()=>{
 const f=fixture();assert.equal((await f.run({basis:'a'.repeat(64)})).code,'REVIEW_STALE');assert.equal((await f.run({expectedId:2})).code,'REVIEW_STALE')
 const history=[{id:7,revision:1,sourceDigest:buildMonth(base).sourceDigest,status:'reviewed_with_issues',snapshot:buildMonth(base).snapshot}];const g=fixture({history,events:raw});const data=await g.service.readMonth(3,month);assert.equal(data.reviewStatus,'stale');assert.equal((await g.run()).status,'reviewed');assert.equal(g.calls[0].revision,2);assert.equal(history[0].snapshot.days[0].durationMs,null)
 const same=fixture({history});assert.equal((await same.run()).replay,true);assert.deepEqual(same.calls,['commit'])
})
test('month still open, nonadmin writes and other teacher reads rejected; own export source allowed',async()=>{
 const f=fixture({admin:false});assert.equal((await f.run()).code,'FORBIDDEN');assert.equal((await fixture().run({month:'2026-12'})).code,'MONTH_OPEN');assert.equal(await f.service.list(3,month,{id:7,isActive:true}),null);assert.ok(await f.service.list(3,month,{id:2,isActive:true}));assert.equal(await f.service.overview(month,{id:2,isActive:true}),null)
})
test('review audit failure rolls back',async()=>{const f=fixture({auditFails:true});await assert.rejects(f.run(),/audit/);assert.equal(f.calls.at(-1),'rollback')})

test('cross-date pending summary is scoped, avoids reasons and restricts detail list to admin',async()=>{
 const {createWorkforcePendingService}=require('../services/workforcePendingService');const seen=[]
 const model={count:async o=>{seen.push(o.where);return 2},findAll:async o=>{seen.push(o);return []}}
 const service=createWorkforcePendingService({Teacher:{findOne:async()=>({id:3})},TeacherClockCorrection:model,TeacherLeaveRequest:model,sequelize:{query:async(sql,o)=>{seen.push({sql,o});return sql.startsWith('SELECT COUNT')?[[{total:'1'}]]:[[]]}}})
 const own=await service.summary({id:2,isActive:true},{details:true});assert.deepEqual(own,{corrections:2,leaves:2,conflicts:1,hasPending:true,admin:false});assert.equal(seen[0].o.replacements.teacherId,3);assert.equal(seen[1].TeacherId,3);assert.ok(seen[0].sql.includes('c.TeacherId=:teacherId'))
 seen.length=0;const admin=await service.summary({id:2,isActive:true,isAdmin:true},{details:true});assert.equal(admin.admin,true);assert.ok(Array.isArray(admin.correctionRows));assert.ok(!seen[0].sql.includes(':teacherId'));assert.equal(await service.summary({id:2,isActive:false}),null)
})
test('workforce UTC guard rejects non-UTC ORM and driver timezones',()=>{
 const {assertWorkforceUtc}=require('../utils/workforceUtc');assert.doesNotThrow(()=>assertWorkforceUtc({options:{timezone:'+00:00'}}));assert.throws(()=>assertWorkforceUtc({options:{timezone:'+08:00'}}));assert.throws(()=>assertWorkforceUtc({options:{timezone:'+00:00',dialectOptions:{timezone:'+08:00'}}}));assert.throws(()=>assertWorkforceUtc({}))
})
