const test=require('node:test'),assert=require('node:assert/strict')
const {parseFilters,presentAudit,createAuditQueryService}=require('../services/auditQueryService')
const {accountLabel}=require('../utils/accountLabel')
const admin={id:1,isAdmin:true,isActive:true}
const users=[{id:1,name:'王老師',userNo:'T0000000001'},{id:2,name:'王老師',userNo:'T0000000002'},{id:3,name:'行政'}]
const people=new Map(users.map(u=>[u.id,accountLabel(u)]))
const row={id:4,actorId:1,entityType:'meeting',entityId:5,action:'update',occurredAt:new Date('2026-12-02T16:03:00Z'),before:{subject:'前',participants:[1],password:'do-not-show',secret:{value:'secret'}},after:{subject:'後',participants:[2],password:'new-secret'},requestId:'abc'}
test('same-name staff are distinct; non-teacher and legacy accounts have a unique fallback',()=>{
  assert.notEqual(accountLabel(users[0]),accountLabel(users[1]));assert.match(accountLabel(users[1]),/T0000000002/);assert.equal(accountLabel(users[2]),'行政｜帳號 #3')
})
test('meeting audit presents before/after identities and Taipei time without raw sensitive keys',()=>{
  const result=presentAudit(row,people);assert.equal(result.time,'2026-12-03 00:03');assert.equal(result.title,'後');assert.equal(result.actor,accountLabel(users[0]));assert.deepEqual(result.changes,[{label:'主題',before:'前',after:'後'},{label:'參與者',before:accountLabel(users[0]),after:accountLabel(users[1])}]);assert.doesNotMatch(JSON.stringify(result),/do-not-show|new-secret|password/)
})
test('account password audit and unsupported modules do not display tokens, JSON or free-form reasons',()=>{
  for(const entityType of ['User','Unknown','__proto__','constructor']){
    const result=presentAudit({...row,entityType,action:'password_reset_issue',before:{password:'secret'},after:{token:'secret',isAdmin:true},reason:'secret'},people)
    assert.doesNotMatch(JSON.stringify(result),/secret/);assert.equal(result.limited,true)
  }
})
test('invalid IDs, array inputs, inverted dates, invalid dates and excessive keywords rejected',()=>{
  for(const q of [{actor:'01'},{entity:'0'},{detail:'2147483648'},{type:['meeting']},{action:'x;drop'},{from:'2026-02-30'},{from:'2026-12-02',to:'2026-12-01'},{q:'x'.repeat(101)}])assert.equal(parseFilters(q),null)
  assert.equal(parseFilters({q:'王老師'}).q,'王老師')
})
test('audit service rejects non-admin and disabled callers before querying; scope uses exact IDs, bounds and stable ordering',async()=>{
  const Op=Object.fromEntries(['gte','lt','gt','in','and','or'].map(k=>[k,Symbol(k)]));let query;let calls=0
  const svc=createAuditQueryService({User:{findAll:async()=>{calls++;return users}},AuditLog:{findAndCountAll:async q=>{query=q;return{rows:[row],count:21}},findAll:async q=>q.attributes[0]==='entityType'?[{entityType:'meeting'}]:[{action:'update'}]},Sequelize:{Op,fn:(...a)=>a,col:v=>v,where:(...a)=>a}})
  assert.equal(await svc.list({...admin,isAdmin:false},parseFilters({})),null);assert.equal(await svc.list({...admin,isActive:false},parseFilters({})),null);assert.equal(calls,0)
  assert.equal(await svc.list(admin,parseFilters({}),{limit:100}),null)
  const result=await svc.list(admin,parseFilters({type:'meeting',entity:'5',actor:'1',action:'update',from:'2026-12-02',to:'2026-12-02',q:'王老師'}),{offset:20,limit:20})
  assert.equal(query.where.entityType,'meeting');assert.equal(query.where.entityId,5);assert.equal(query.where.actorId,1);assert.equal(query.where.action,'update');assert.equal(query.where.occurredAt[Op.gte].toISOString(),'2026-12-01T16:00:00.000Z');assert.equal(query.where.occurredAt[Op.lt].toISOString(),'2026-12-02T16:00:00.000Z');assert.equal(query.offset,20);assert.equal(query.limit,20);assert.deepEqual(query.order,[['occurredAt','DESC'],['id','DESC']]);assert.ok(query.where[Op.and][0][Op.or].some(x=>x.actorId?.[Op.in]?.length===2));assert.equal(result.count,21);assert.equal(result.rows[0].title,'後')
})

test('diary audit exposes title and named attachment differences but excludes unapproved fields',()=>{
 const result=presentAudit({...row,entityType:'diary',before:{subject:'日誌',attachmentNames:[{id:1,name:'原始.pdf',secret:'hidden'}],attachments:[1]},after:{subject:'日誌',attachmentNames:[{id:2,name:'更新.png'}],attachments:[2],secret:'hidden'},reason:null},people)
 assert.equal(result.title,'日誌');assert.equal(result.limited,false)
 assert.ok(result.changes.some(c=>c.label==='附件名稱'&&c.before==='原始.pdf (#1)'&&c.after==='更新.png (#2)'))
 assert.doesNotMatch(JSON.stringify(result),/hidden/)
})

test('history preview accepts diary only with administrator and an exact entity, preserving the limited JSON response', async () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
  const source = fs.readFileSync(path.join(__dirname, '../controllers/auditController.js'), 'utf8')
  const module = { exports: {} }
  const fakeModels = {}
  const calls = []
  const lookup = {
    ...require('../services/auditQueryService'),
    createAuditQueryService(models) {
      assert.equal(models, fakeModels)
      return { async list(viewer, filters, pagination) {
        calls.push({viewer, filters, pagination})
        return {count: 1, rows: [{id: 7, title: '日誌', time: '2026-12-03 00:03', actor: '王老師', action: '修改', changes: [], reason: null, hidden: 'not exposed'}]}
      } }
    }
  }
  const realRequire = require('node:module').createRequire(path.join(__dirname, '../controllers/auditController.js'))
  vm.runInNewContext(source, {module, require(name) {return name === '../models' ? fakeModels : name === '../services/auditQueryService' ? lookup : realRequire(name)}})
  async function invoke(user, query) {
    const req = {user, query, get: () => 'application/json', accepts: () => 'json'}
    const res = {req, code: 200, data: null, set() {}, vary() {}, status(n) {this.code=n;return this}, sendStatus(n) {this.code=n;return this}, send(v) {this.data=v;return this}, json(v) {this.data=v;return this}}
    await module.exports.list(req,res)
    return res
  }
  for (const [viewer, query, code] of [
    [{...admin,isAdmin:false}, {format:'history',type:'diary',entity:'5'},403],
    [{...admin,isActive:false}, {format:'history',type:'diary',entity:'5'},403],
    [admin,{format:'history',type:'diary'},400],
    [admin,{format:'history',type:'User',entity:'5'},400]
  ]) assert.equal((await invoke(viewer,query)).code,code)
  assert.equal(calls.length,0)
  for (const type of ['meeting','diary','SchoolAnnouncement']) {
    const response = await invoke(admin,{format:'history',type,entity:'5'})
    assert.equal(response.code,200)
    assert.equal(calls.at(-1).filters.type,type)
    assert.equal(calls.at(-1).filters.entity,'5')
    assert.equal(calls.at(-1).pagination.limit,20)
    assert.equal(response.data.count,1)
    assert.equal(response.data.rows[0].title,'日誌')
    assert.equal(Object.hasOwn(response.data.rows[0],'hidden'),false)
  }
})
