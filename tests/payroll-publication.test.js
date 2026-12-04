const test=require('node:test'),assert=require('node:assert/strict')
const migration=require('../migrations/20261126014200-add-payroll-publication-status')
const {isPublished,canPublish,payrollSummary}=require('../services/payrollPublicationRules')
const {digest,historicalDifferences}=require('../services/payrollStatementRules')
const {presentAudit}=require('../services/auditQueryService')
const fs=require('node:fs'),path=require('node:path')
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8')
test('publication migration labels prior rows legacy, defaults future inserts pending, and resumes after partial DDL',async()=>{
 const S={ENUM:(...values)=>values},columns={},rows=[{status:'verified'},{status:'draft'}],calls=[]
 const q={describeTable:async()=>({...columns}),addColumn:async(t,k,f)=>{assert.equal(t,'PayrollStatements');assert.equal(k,'publicationStatus');assert.equal(f.allowNull,false);assert.equal(f.defaultValue,'legacy');columns[k]=f;rows.forEach(r=>r[k]=f.defaultValue);calls.push('add')},changeColumn:async(t,k,f)=>{assert.equal(f.defaultValue,'pending');assert.deepEqual(f.type,['legacy','pending','published']);columns[k]=f;calls.push('change')}}
 await migration.up(q,S);assert.deepEqual(calls,['add','change']);assert.equal(isPublished(rows[0]),true);assert.equal(isPublished(rows[1]),false);assert.equal(columns.publicationStatus.defaultValue,'pending')
 rows.push({status:'verified',publicationStatus:'pending'});await migration.up(q,S);assert.deepEqual(calls,['add','change','change']);assert.equal(rows[2].publicationStatus,'pending');await assert.rejects(migration.down(),/preserved/)
})
test('unrecognized and pending publication states fail closed; published snapshot still needs a valid ledger for amounts',()=>{
 for(const value of [undefined,null,'unexpected','pending'])assert.equal(isPublished({status:'verified',publicationStatus:value}),false)
 assert.equal(canPublish({status:'draft',publicationStatus:'pending'}),false);assert.equal(canPublish({status:'verified',publicationStatus:'pending'}),true)
 assert.equal(payrollSummary({status:'verified',publicationStatus:'published'},[],'2026-12-02').paymentLabel,'帳務待核對')
})
test('publishing without changing review revision leaves historical difference references unchanged',()=>{
 const basis={teacher:{id:10},month:'2026-10',rows:[{key:'lesson:1',amount:1000}],negative:[],attendanceBasis:null,total:1000},row={id:1,TeacherId:10,salaryMonth:'2026-10',status:'verified',publicationStatus:'pending',version:5,snapshot:{basis,manualDelta:0,amount:1000},sourceDigest:digest(basis),amount:1000,currentAmount:1000,ledgerVersion:0}
 const expected={...basis,rows:[{key:'lesson:1',amount:1200}],total:1200},ref=historicalDifferences(row,expected)[0].ref
 assert.equal(historicalDifferences({...row,publicationStatus:'published'},expected)[0].ref,ref)
})
test('publish audit exposes only the permitted state transition and reason; route and templates retain CSRF and explicit confirmation',()=>{
 const a=presentAudit({id:1,entityId:3,entityType:'PayrollStatement',action:'publish',actorId:1,before:{publicationStatus:'pending'},after:{publicationStatus:'published',sourceDigest:'private'},reason:'confirmed',occurredAt:new Date('2026-12-02T00:00:00Z')});assert.equal(a.action,'公布');assert.deepEqual(a.changes,[{label:'公布狀態',before:'待公布',after:'已公布'}]);assert.equal(a.reason,'confirmed')
 const routes=read('routes/adminSalaryRoutes.js'),template=read('views/admin/salary/statement.handlebars');assert.match(routes,/router.use\(authenticatedAdmin\)/);assert.match(routes,/router.post\('\/statements\/:id\/publish',payroll.publish\)/);assert.match(template,/\/publish"><input type="hidden" name="_csrf"/);assert.match(template,/name="confirmed" value="1" required/);assert.match(template,/\{\{#if canPay\}\}/)
 assert.match(read('views/partials/workspace/employee-detail-tabs.handlebars'),/\/payroll.*薪資紀錄/)
})
