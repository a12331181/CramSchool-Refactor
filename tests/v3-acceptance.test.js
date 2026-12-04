const test=require('node:test'),assert=require('node:assert/strict')
const {inspectPayroll,checkDatabase,checkTemplates}=require('../scripts/check-v3')
const {digest}=require('../services/payrollStatementRules')
const today='2026-12-04'
const basis={teacher:{id:2},month:'2026-11',rows:[{key:'lesson:1',amount:1000}],total:1000}
const verified={id:1,TeacherId:2,salaryMonth:'2026-11',status:'verified',publicationStatus:'published',snapshot:{basis,manualDelta:0,amount:1000},sourceDigest:digest(basis),amount:1000,currentAmount:1000,ledgerVersion:0}
test('read-only acceptance identifies corrupt formal snapshots and unpublished ledger events',()=>{
 assert.equal(inspectPayroll(verified,[],today),null)
 assert.equal(inspectPayroll({...verified,publicationStatus:'legacy'},[],today),null)
 assert.equal(inspectPayroll({...verified,publicationStatus:'pending'},[],today),null)
 assert.equal(inspectPayroll({...verified,publicationStatus:'pending',ledgerVersion:1},[],today),'UNPUBLISHED_LEDGER')
 assert.equal(inspectPayroll({...verified,sourceDigest:'broken'},[],today),'PAYROLL_SNAPSHOT_REVIEW')
 assert.equal(inspectPayroll({...verified,status:'draft',publicationStatus:'pending'},[],today),'DRAFT_HAS_FORMAL_VALUES')
 assert.equal(inspectPayroll({...verified,status:'draft',publicationStatus:'legacy',amount:null,currentAmount:null},[],today),null)
})
test('acceptance preflight runs a read-only transaction, reports aggregate counts and always rolls back',async()=>{
 const calls=[];let pages=0
 const db={query:async sql=>{calls.push(sql);return sql.includes('COUNT')?[[{total:0}]]:[[]]},execute:async(sql,args)=>{
  calls.push(sql);if(sql.includes('SequelizeMeta'))return [[{total:1}]]
  if(sql.includes('information_schema'))return [[{COLUMN_DEFAULT:'pending',IS_NULLABLE:'NO',COLUMN_TYPE:"enum('legacy','pending','published')"}]]
  if(sql.includes('FROM PayrollStatements'))return [pages++?[]:[verified,{...verified,id:2,publicationStatus:'pending',ledgerVersion:1}]]
  assert.deepEqual(args,[1,2]);return [[]]
 }}
 const report=await checkDatabase(db,today);assert.deepEqual(report,{migration:true,publicationColumn:true,statements:2,events:0,issues:{UNPUBLISHED_LEDGER:1}})
 assert.equal(calls[0],'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');assert.equal(calls[1],'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');assert.equal(calls.at(-1),'ROLLBACK')
 assert.ok(calls.slice(2,-1).every(sql=>sql.startsWith('SELECT')))
 await assert.rejects(checkDatabase({...db,execute:async()=>{throw Error('broken')}},today),/broken/);assert.equal(calls.at(-1),'ROLLBACK')
})
test('missing publication migration stops the check before querying payroll records',async()=>{
 const calls=[];const db={query:async sql=>{calls.push(sql)},execute:async sql=>{calls.push(sql);return sql.includes('SequelizeMeta')?[[{total:0}]]:[[]]}}
 const report=await checkDatabase(db,today);assert.deepEqual(report.issues,{PUBLICATION_MIGRATION_REQUIRED:1});assert.equal(calls.length,5)
})
test('template preflight traverses layouts and partials and reports only relative filenames',t=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'v3-views-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));fs.mkdirSync(path.join(dir,'partials'));fs.writeFileSync(path.join(dir,'ok.handlebars'),'good');fs.writeFileSync(path.join(dir,'partials','bad.handlebars'),'bad');fs.writeFileSync(path.join(dir,'ignore.txt'),'bad')
 assert.deepEqual(checkTemplates({precompile:s=>{if(s==='bad')throw Error('private')}},dir),{checked:2,invalid:['partials/bad.handlebars']})
})
