const test=require('node:test')
const assert=require('node:assert/strict')
const {createQuickClock}=require('../middlewares/quickClock')
const {createTeacherClockService}=require('../services/teacherClockService')
const {createHrScheduleService}=require('../services/hrScheduleService')
const {createHrRequestsController}=require('../controllers/hrRequestsController')
const {createWorkforcePendingService}=require('../services/workforcePendingService')
const admin={id:4,isActive:true,isAdmin:1}, own={id:4,isActive:true,isAdmin:false}
const req=(user,query={})=>({user,query,method:'GET',get:()=> 'text/html',accepts:()=> 'html'})
const res=()=>({locals:{},req:{get:()=>''},vary(){},sendStatus(code){this.code=code;return this},status(code){this.code=code;return this},send(){return this},set(k,v){this[k]=v;return this},render(view,data){this.view=view;this.data=data;return this},redirect(code,url){this.code=code;this.url=url;return this}})
test('header clock actions are owner-scoped and effective-policy gated',async()=>{
 for(const [mode,status,visible] of [['fixed',1,true],['flexible',1,true],['teaching_only',1,false],['fixed',2,false],[undefined,1,false]]){
  const c=createQuickClock({Teacher:{findOne:async q=>(assert.deepEqual(q.where,{UserId:4}),{id:3,status})},TeacherWorkPolicy:{findAll:async q=>(assert.deepEqual(q.where,{TeacherId:3}),[{effectiveOn:'2026-12-01',mode},{effectiveOn:'2027-01-01',mode:'fixed'}])},today:()=> '2026-12-04',key:()=> 'uuid'})
  const r=res();let called=0;await c(req(admin),r,()=>called++);assert.equal(called,1);assert.equal(Boolean(r.locals.quickClock),visible);if(visible)assert.equal(r.locals.quickClock.length,4)
 }
 const c=createQuickClock({Teacher:{findOne:()=>assert.fail('disabled user read')}});await c(req({id:4,isActive:false}),res(),()=>{})
})
test('quick clock POST rechecks current policy inside transaction and preserves legacy clock semantics',async()=>{
 const writes=[],tx={LOCK:{UPDATE:'UPDATE'},commit:async()=>writes.push('commit'),rollback:async()=>writes.push('rollback')}
 let mode='teaching_only'
 const s=createTeacherClockService({now:()=>new Date('2026-12-04T06:00:00Z'),sequelize:{transaction:async()=>tx,query:async()=>[[{id:1}]]},User:{findByPk:async()=>({isActive:true,sessionVersion:1})},Teacher:{findOne:async()=>({id:3,status:1})},TeacherClockEvent:{findOne:async()=>null,findAll:async()=>[],create:async row=>(writes.push(row),{id:1})},TeacherShift:{findOne:async()=>null},TeacherWorkPolicy:{findAll:async q=>(assert.equal(q.transaction,tx),assert.deepEqual(q.where,{TeacherId:3}),[{effectiveOn:'2026-12-01',mode}])}})
 const input={actor:{id:4,sessionVersion:1},kind:'clock_in',requestKey:'01234567-1234-4123-8123-0123456789ab'}
 assert.equal((await s.clock({...input,quick:true})).code,'FORBIDDEN');assert.deepEqual(writes,['rollback'])
 mode='flexible';assert.equal((await s.clock({...input,quick:true})).ok,true);assert.equal(writes[1].TeacherId,3)
 mode='teaching_only';assert.equal((await s.clock(input)).ok,true)
})
function scheduleFixture(){
 const seen=[],Op={between:Symbol(),lte:Symbol(),lt:Symbol(),gt:Symbol()}
 const service=createHrScheduleService({Op,Course:{},Teacher:{findAll:async()=>[{id:1,name:'A',status:1},{id:2,name:'B',status:3}]},TeacherShift:{findAll:async q=>(seen.push(q.where),[{TeacherId:1,TeacherWorkPolicyId:5,workDate:'2026-12-04',segments:[{start:780,end:900,breaks:[]}]}])},TeacherWorkPolicy:{findAll:async()=>[{id:5,TeacherId:1,effectiveOn:'2026-12-01',mode:'fixed'}]},Calendar:{findAll:async q=>(seen.push(q.where),[{id:9,CourseId:3,TeacherId:1,startAt:'2026-12-04T08:00:00Z',endAt:'2026-12-04T09:00:00Z',status:'scheduled','Course.name':'Math'}])}})
 return{service,seen,Op}
}
test('schedule separates stored work shifts and assigned teaching; restricts scope and uses Taipei dates',async()=>{
 const {service,seen,Op}=scheduleFixture(),filters={month:'2026-12',day:'2026-12-04',view:'week',teacherId:1}
 assert.equal(await service.list(own,filters),null);assert.equal(seen.length,0)
 const data=await service.list(admin,filters);assert.equal(data.start,'2026-11-30');assert.equal(data.end,'2026-12-06');assert.equal(data.rows.length,7)
 assert.deepEqual(seen[0].TeacherId,[1]);assert.deepEqual(seen[1].status,['scheduled','completed']);assert.equal(seen[1].startAt[Op.lt].toISOString(),'2026-12-06T16:00:00.000Z')
 const entries=data.rows.find(r=>r.day==='2026-12-04').entries;assert.equal(entries.length,2);assert.equal(entries[0].shift,true);assert.equal(entries[1].time,'16:00–17:00');assert.match(entries[1].href,/\/admin\/courses\/3/)
 assert.equal(await service.list(admin,{...filters,teacherId:99}),null);assert.equal(await service.list(admin,{...filters,day:'2026-11-30'}),null)
})
test('schedule supports month and list views and year boundary without throwing',async()=>{
 const {service}=scheduleFixture(),base={month:'2026-12',day:'2026-12-04',teacherId:null}
 const month=await service.list(admin,{...base,view:'month'});assert.equal(month.rows.length,31);assert.equal(month.grid.length,32);assert.equal(month.grid[0].blank,true)
 const list=await service.list(admin,{...base,view:'list'});assert.equal(list.calendar,false)
 const edge=await service.list(admin,{...base,month:'2000-01',day:'2000-01-01',view:'week'});assert.equal(edge.rows.length,7)
 const last=await service.list(admin,{...base,month:'2199-12',day:'2199-12-31',view:'month'});assert.equal(last.end,'2199-12-31')
})
test('request queue reads only selected category, bounded pagination, and identifies self review',async()=>{
 const controller=createHrRequestsController({pending:{summary:async (v,o)=>(assert.equal(v,admin),assert.deepEqual(o,{details:true,kind:'correction',offset:20,limit:20}),{admin:true,leaves:1,corrections:21,conflicts:0,correctionRows:[{id:7,TeacherId:3,workDate:'2026-12-01'}]})},Teacher:{findAll:async q=>(assert.deepEqual(q.where,{id:[3]}),[{id:3,UserId:4,name:'Own'}])}})
 const r=res();await controller(req(admin,{kind:'correction',page:'2'}),r);assert.equal(r.view,'admin/hr/requests');assert.equal(r.data.rows[0].sequence,21);assert.equal(r.data.rows[0].selfBlocked,true);assert.equal(r.data.rows[0].href,'/admin/teachers/3/work-clock?day=2026-12-01&requestPage=2#correction-7');assert.equal(r.data.next,null)
 const r2=res();await controller(req(own),r2);assert.equal(r2.code,403)
 const r3=res();await controller(req(admin,{kind:['leave']}),r3);assert.equal(r3.code,400)
})
test('pending service parameterizes conflict pagination and never fetches reasons or other detail categories',async()=>{
 const calls=[];const model={count:async()=>1,findAll:async()=>assert.fail('unselected category')}
 const s=createWorkforcePendingService({Teacher:{findOne:async()=>({id:3})},TeacherClockCorrection:model,TeacherLeaveRequest:model,sequelize:{query:async(sql,o)=>(calls.push({sql,o}),sql.startsWith('SELECT COUNT')?[[{total:1}]]:[[]])}})
 await s.summary(admin,{details:true,kind:'conflict',offset:20,limit:20});assert.match(calls[1].sql,/LIMIT :limit OFFSET :offset/);assert.deepEqual(calls[1].o.replacements,{limit:20,offset:20});assert.ok(!calls[1].sql.includes('reason'));assert.equal(await s.summary(admin,{details:true,limit:101}),null)
})
test('all new HR tabs are admin only and map to a single active sidebar entry',()=>{
 const menu=require('../config/workspace-menu'),page=require('../config/workspace-pages'),{navigationFor}=require('../utils/workspaceNavigation')
 for(const [view,tab,url] of [['admin/hr/schedule','admin-hr-schedule','/admin/hr/schedule'],['admin/hr/requests','admin-hr-requests','/admin/hr/requests'],['teachers/work-attendance-overview','admin-attendance-review','/admin/hr/attendance']]){
  assert.deepEqual(menu.workspaceSection(own,tab,{}),[]);assert.equal(menu.workspaceSection(admin,tab,{}).find(t=>t.active).href,url)
  assert.equal(menu(admin,tab).groups.flatMap(g=>g.items).filter(t=>t.active).length,1);assert.ok(page(view,{user:admin,workspaceNav:navigationFor(url,true)}).breadcrumbs.some(b=>b.href==='/admin/hr'))
 }
})
