// Read-only acceptance preflight. Never seed, migrate, start the app or log records.
const fs = require('node:fs')
const { stage: logStage, failure } = require('./health-check-runner')
const path = require('node:path')
const { createRequire } = require('node:module')
const { getDatabaseConfig, getMysqlCompatibilityFlags, getEnvironment } = require('../config/runtime')
const { getTaipeiDate } = require('../utils/date')
const { payrollState } = require('../services/payrollLedgerRules')
const { isPublished, canPublish } = require('../services/payrollPublicationRules')
const migration = '20261126014200-add-payroll-publication-status.js'
const root = path.resolve(__dirname, '..')

function inspectPayroll(row, events, today) {
  if (row.status === 'draft') {
    return row.publicationStatus === 'pending' || row.publicationStatus === 'legacy'
      ? (events.length || row.ledgerVersion !== 0 || row.amount !== null || row.currentAmount !== null ? 'DRAFT_HAS_FORMAL_VALUES' : null)
      : 'INVALID_PUBLICATION_STATE'
  }
  if (!isPublished(row) && !canPublish(row)) return 'INVALID_PUBLICATION_STATE'
  if (canPublish(row) && (events.length || row.ledgerVersion !== 0)) return 'UNPUBLISHED_LEDGER'
  try { const state = payrollState(row, events, today); return state.ok ? null : state.code }
  catch { return 'INVALID_PAYROLL_DATA' }
}
function checkTemplates(handlebars, dir = path.join(root, 'views')) {
  let checked = 0
  const invalid = []
  for (const entry of fs.readdirSync(dir, {recursive:true,withFileTypes:true})) {
    if (!entry.isFile() || !entry.name.endsWith('.handlebars')) continue
    const file = path.join(entry.parentPath ?? entry.path, entry.name)
    checked++
    try { handlebars.precompile(fs.readFileSync(file,'utf8')) }
    catch { invalid.push(path.relative(dir,file).split(path.sep).join('/')) }
  }
  return {checked,invalid}
}
async function checkDatabase(db, today = getTaipeiDate(), enter = () => {}) {
  const report = {migration:false, publicationColumn:false, statements:0, events:0, issues:{}}
  const issue = (code, count=1) => { if(count) report.issues[code]=(report.issues[code]??0)+count }
  enter('read-only transaction')
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
  await db.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY')
  try {
    enter('migration and schema')
    const [m] = await db.execute('SELECT COUNT(*) AS total FROM SequelizeMeta WHERE name = ?', [migration])
    report.migration = Number(m[0].total)===1
    const [c] = await db.execute("SELECT COLUMN_DEFAULT, IS_NULLABLE, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'PayrollStatements' AND COLUMN_NAME = 'publicationStatus'")
    report.publicationColumn = c.length===1 && c[0].COLUMN_DEFAULT==='pending' && c[0].IS_NULLABLE==='NO' && c[0].COLUMN_TYPE==="enum('legacy','pending','published')"
    if (!report.migration || !report.publicationColumn) { issue('PUBLICATION_MIGRATION_REQUIRED'); return report }
    enter('payroll data')
    const [orphan] = await db.query('SELECT COUNT(*) AS total FROM PayrollEvents e LEFT JOIN PayrollStatements s ON s.id=e.PayrollStatementId WHERE s.id IS NULL')
    issue('ORPHAN_PAYROLL_EVENTS',Number(orphan[0].total))
    let cursor=0
    for (;;) {
      const [rows]=await db.execute('SELECT id, TeacherId, salaryMonth, status, publicationStatus, snapshot, sourceDigest, amount, currentAmount, ledgerVersion FROM PayrollStatements WHERE id > ? ORDER BY id ASC LIMIT 100',[cursor])
      if (!rows.length) break
      const ids=rows.map(r=>r.id)
      const [events]=await db.execute(`SELECT id, PayrollStatementId, kind, amount, cashOn, paymentMethod, sourceEventId, correctsEventId, adjustmentKind, sourceRef, delta, recordedAt FROM PayrollEvents WHERE PayrollStatementId IN (${ids.map(()=>'?').join(',')}) ORDER BY id ASC`,ids)
      const grouped=new Map(ids.map(id=>[id,[]]))
      for(const e of events) grouped.get(e.PayrollStatementId).push(e)
      for(const row of rows) { const code=inspectPayroll(row,grouped.get(row.id),today); if(code)issue(code) }
      report.statements+=rows.length;report.events+=events.length;cursor=ids[ids.length-1]
    }
    return report
  } finally { await db.query('ROLLBACK') }
}
let currentStage = 'environment'
function enter(name) { currentStage = name; logStage('check-v3', name) }
async function main() {
  enter('environment')
  if(getEnvironment()!=='test') throw Error('Only the isolated test environment is permitted.')
  const config=getDatabaseConfig()
  enter('templates')
  const handlebars=createRequire(require.resolve('express-handlebars'))('handlebars')
  const templates=checkTemplates(handlebars)
  enter('connection')
  const db=await require('mysql2/promise').createConnection({ flags: getMysqlCompatibilityFlags(),host:config.host,port:config.port,database:config.database,user:config.username,password:config.password,timezone:config.timezone,dateStrings:['DATE'],connectTimeout:5000})
  try {
    const database=await checkDatabase(db, undefined, enter)
    process.stdout.write(JSON.stringify({templates,database},null,2)+'\n')
    if(!templates.checked||templates.invalid.length||Object.keys(database.issues).length) {
      logStage('check-v3', 'validation issues')
      process.exitCode=1
    }
  } finally {logStage('check-v3', 'connection cleanup'); await db.end()}
}
if(require.main===module)main().catch(error=>{failure('check-v3',currentStage,error);process.exitCode=1})
module.exports={inspectPayroll,checkTemplates,checkDatabase}
