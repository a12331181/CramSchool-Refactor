const test = require('node:test')
const assert = require('node:assert/strict')
const { relations, tables, enrollmentIndex, attendIndex, teacherIndex, supportedVersion, inspectCoreRelationships, alterStatements } = require('../database/migrationHelpers/coreRelationships')
const migration = require('../migrations/20261126010300-enforce-core-relationship-constraints')

function fixture({ version = '8.0.36', foreignKeyChecks = 1, lowercaseTables = false, dataAnomaly = null, drift = null, preexisting = false, markerExpression = "(case when (`status` = _utf8mb4'active') then 1 else NULL end)", markerExtra = 'STORED GENERATED' } = {}) {
  const statements = []
  const tableName = name => lowercaseTables ? name.toLowerCase() : name
  const tableRows = tables.map(table => ({ tableName: tableName(table), engine: 'InnoDB' }))
  const columns = tables.map(table => ({ tableName: tableName(table), columnName: 'id', dataType: 'int', columnType: 'int(11)', isNullable: 'NO', columnKey: 'PRI' }))
  for (const rel of relations) columns.push({ tableName: tableName(rel.table), columnName: rel.column, dataType: 'int', columnType: 'int', isNullable: rel.nullable ? 'YES' : 'NO' })
  columns.push({
    tableName: tableName('Enrollments'),
    columnName: 'activeMarker',
    dataType: 'tinyint',
    extra: markerExtra,
    generationExpression: markerExpression
  })
  for (const [table, column] of [['Enrollments', 'status'], ['Calendars', 'status'], ['Calendars', 'startAt'], ['Calendars', 'endAt']]) columns.push({ tableName: tableName(table), columnName: column })
  const index = (table, name, cols) => cols.map((columnName, index) => ({ tableName: tableName(table), indexName: name, nonUnique: 0, ordinal: index + 1, columnName, subPart: null }))
  const indexes = tables.flatMap(table => index(table, 'PRIMARY', ['id']))
  for (const idx of [enrollmentIndex, attendIndex]) indexes.push(...index(idx.table, idx.name, idx.columns))
  if (preexisting) indexes.push(...index('Teachers', 'old_teacher_unique', ['UserId']))
  const fkRow = rel => ({ tableName: tableName(rel.table), constraintName: rel.name || 'old_' + rel.table + '_' + rel.column, ordinal: 1, columnName: rel.column,
    referencedSchema: 'school_test', referencedTable: tableName(rel.parent), referencedColumn: 'id', deleteRule: rel.onDelete || 'RESTRICT', updateRule: 'NO ACTION' })
  const fks = relations.filter(r => r.existing || preexisting && r.name === 'fk_core_calendars_teacher').map(fkRow)
  const checks = [{ tableName: tableName('RecordAttachments'), constraintName: 'ck_record_owner', enforced: 'YES', checkClause: '((`DiaryId` is null) <> (`MeetingId` is null))' }]
  if (drift === 'signedness') columns.find(c => c.tableName === tableName('Attends') && c.columnName === 'StudentId').columnType = 'int unsigned'
  if (drift === 'missing_fk') fks.splice(0, 1)
  if (drift === 'delete_rule') fks[0].deleteRule = 'CASCADE'
  if (drift === 'check') checks[0].enforced = 'NO'
  if (drift === 'marker') columns.find(c => c.columnName === 'activeMarker').generationExpression = '1'
  if (drift === 'unique') indexes.find(i => i.indexName === attendIndex.name).nonUnique = 1
  if (drift === 'name_conflict') fks[0].constraintName = 'fk_core_calendars_teacher'
  const db = { async query(sql) {
    statements.push(sql)
    if (/^SELECT VERSION/.test(sql)) return [[{ version, databaseName: 'school_test', lowerCaseTableNames: lowercaseTables ? 1 : 0, sessionFK: foreignKeyChecks, globalFK: foreignKeyChecks, sessionTimeZone: '+00:00' }]]
    if (/FROM information_schema\.TABLES\b/.test(sql)) return [tableRows]
    if (/FROM information_schema\.COLUMNS\b/.test(sql)) return [columns]
    if (/FROM information_schema\.STATISTICS\b/.test(sql)) return [indexes]
    if (/FROM information_schema\.KEY_COLUMN_USAGE\b/.test(sql)) return [fks]
    if (/FROM information_schema\.TABLE_CONSTRAINTS\b/.test(sql)) return [checks]
    if (/^ALTER TABLE/.test(sql)) {
      if (sql.includes('ADD UNIQUE INDEX')) indexes.push(...index('Teachers', teacherIndex.name, teacherIndex.columns))
      for (const rel of relations.filter(r => r.name && sql.includes('ADD CONSTRAINT `' + r.name + '`'))) fks.push(fkRow(rel))
      return [[]]
    }
    if (dataAnomaly === 'duplicate' && /GROUP BY UserId HAVING/.test(sql)) return [[{ userId: 7, recordCount: 2 }]]
    if (dataAnomaly === 'orphan' && /FROM `Attends` c\s+LEFT JOIN `Students`/.test(sql)) return [[{ id: 23, referenceId: 999 }]]
    if (dataAnomaly === 'mismatch' && /FROM Attends a/.test(sql)) return [[{ id: 99 }]]
    if (dataAnomaly === 'invalid_session' && /FROM Calendars WHERE status IS NOT NULL/.test(sql)) return [[{ id: 5 }]]
    if (dataAnomaly === 'owner' && /FROM RecordAttachments\s+WHERE/.test(sql)) return [[{ id: 5 }]]
    if (/^SELECT/.test(sql)) return [[]]
    throw Error('Unexpected SQL: ' + sql)
  } }
  return { db, statements, fks, indexes }
}

test('preflight checks MySQL enforced CHECK support and refuses disabled FK checks', async () => {
  assert.equal(supportedVersion('8.0.16'), true); assert.equal(supportedVersion('8.4.0'), true)
  for (const version of ['5.7.44', '8.0.15', '10.11.3-MariaDB', 'invalid']) {
    assert.equal(supportedVersion(version), false)
    const f = fixture({ version }); const report = await inspectCoreRelationships(f.db)
    assert.equal(report.issues[0].code, 'UNSUPPORTED_SCHEMA_SERVER'); assert.equal(f.statements.length, 1)
  }
  const f = fixture({ foreignKeyChecks: 0 }); assert.equal((await inspectCoreRelationships(f.db)).issues[0].code, 'FOREIGN_KEY_CHECKS_DISABLED'); assert.equal(f.statements.length, 1)
})
test('clean schema plans exactly eleven missing FKs and a teacher unique index without recreating previous indexes', async () => {
  const f = fixture(); const report = await inspectCoreRelationships(f.db)
  assert.deepEqual(report.issues, []); assert.equal(report.additions.filter(x => x.kind === 'foreignKey').length, 11); assert.equal(report.additions.filter(x => x.kind === 'unique').length, 1)
  assert.ok(report.existing.some(x => x.name === enrollmentIndex.name)); assert.ok(report.existing.some(x => x.name === attendIndex.name))
  assert.ok(f.statements.every(s => /^SELECT/.test(s)))
  const ddl = alterStatements(report.additions)
  assert.equal(ddl.length, 6); assert.ok(ddl.every(s => /^ALTER TABLE/.test(s))); assert.ok(ddl.every(s => !/DROP|MODIFY|DELETE FROM|SET FOREIGN_KEY_CHECKS/.test(s)))
  assert.equal(ddl.filter(s => s.includes('ADD CONSTRAINT')).length, 5)
  assert.match(ddl.join('\n'), /FOREIGN KEY \(`EnrollmentId`\) REFERENCES `Enrollments` \(`id`\) ON DELETE RESTRICT ON UPDATE RESTRICT/)
  assert.throws(() => alterStatements([{ kind: 'foreignKey', table: 'Users', name: 'unknown' }]))
})
test('preexisting equivalent constraints and lowercase table names are recognized without duplicate DDL', async () => {
  const f = fixture({ lowercaseTables: true, preexisting: true }); const report = await inspectCoreRelationships(f.db)
  assert.deepEqual(report.issues, []); assert.equal(report.additions.length, 10)
  assert.ok(!report.additions.some(a => a.name === teacherIndex.name || a.name === 'fk_core_calendars_teacher'))
})
test('schema drift is reported before any DDL or data checks', async () => {
  for (const [drift, expected] of [['signedness', 'COLUMN_SCHEMA_DRIFT'], ['missing_fk', 'MISSING_EXISTING_FOREIGN_KEY'], ['delete_rule', 'FOREIGN_KEY_SCHEMA_DRIFT'], ['check', 'RECORD_OWNER_CHECK_DRIFT'], ['marker', 'ACTIVE_MARKER_SCHEMA_DRIFT'], ['unique', 'EXISTING_UNIQUE_SCHEMA_DRIFT'], ['name_conflict', 'FOREIGN_KEY_NAME_CONFLICT']]) {
    const f = fixture({ drift }); const report = await inspectCoreRelationships(f.db)
    assert.ok(report.issues.some(i => i.code === expected), drift)
    await assert.rejects(migration.up({ sequelize: f.db }), /未執行 DDL/)
    assert.ok(f.statements.every(s => /^SELECT/.test(s)))
    assert.ok(!f.statements.some(s => /GROUP BY UserId HAVING/.test(s)))
  }
})
test('duplicate users, orphan data, enrollment mismatch, invalid sessions and malformed owner rows stop migration', async () => {
  for (const [dataAnomaly, code] of [['duplicate', 'DUPLICATE_TEACHER_USER'], ['orphan', 'ORPHAN_REFERENCE'], ['mismatch', 'ATTEND_ENROLLMENT_MISMATCH'], ['invalid_session', 'INVALID_FORMAL_SESSION'], ['owner', 'INVALID_RECORD_OWNER']]) {
    const f = fixture({ dataAnomaly }); const report = await inspectCoreRelationships(f.db)
    const issue = report.issues.find(i => i.code === code); assert.ok(issue); assert.equal(issue.samples.length, 1)
    await assert.rejects(migration.up({ sequelize: f.db }), /未執行 DDL/)
    assert.ok(f.statements.every(s => /^SELECT/.test(s)))
  }
})
test('migration applies grouped ADD-only DDL then verifies all expected constraints in simulation', async () => {
  const f = fixture(); await migration.up({ sequelize: f.db })
  const ddl = f.statements.filter(sql => /^ALTER TABLE/.test(sql)); assert.equal(ddl.length, 6)
  const after = await inspectCoreRelationships(f.db); assert.deepEqual(after.issues, []); assert.deepEqual(after.additions, [])
  await migration.up({ sequelize: f.db }); assert.equal(f.statements.filter(sql => /^ALTER TABLE/.test(sql)).length, 6)
  await assert.rejects(migration.down({ sequelize: f.db }), /不可直接 undo/)
})
// 相容不同 MySQL 版本回傳的 Generated Column 運算式格式。
test('active marker accepts equivalent MySQL generation expressions', async () => {
  const expressions = [
    "CASE WHEN status = 'active' THEN 1 ELSE NULL END",
    "(case when (`status` = _utf8mb4'active') then 1 else NULL end)",
    "(case when (`status` = _utf8mb4\\'active\\') then 1 else NULL end)"
  ]

  for (const markerExpression of expressions) {
    const f = fixture({
      version: '8.0.25',
      markerExpression
    })

    const report = await inspectCoreRelationships(f.db)

    assert.deepEqual(report.issues, [], markerExpression)
    assert.equal(report.additions.length, 12)
    assert.ok(f.statements.every(s => /^SELECT/.test(s)))
  }
})

// 格式相容性修正不能放寬原本的資料庫結構保護。
test('active marker rejects incompatible expressions and virtual columns', async () => {
  const invalidMarkers = [
    {
      markerExpression: "CASE WHEN status = 'inactive' THEN 1 ELSE NULL END"
    },
    {
      markerExpression: "CASE WHEN status = 'active' THEN 0 ELSE NULL END"
    },
    {
      markerExpression: "CASE WHEN status = 'active' THEN 1 ELSE 0 END"
    },
    {
      markerExpression: "(case when (`status` = _utf8mb4\\'inactive\\') then 1 else NULL end)"
    },
    {
      markerExpression: '1'
    },
    {
      markerExtra: 'VIRTUAL GENERATED'
    }
  ]

  for (const params of invalidMarkers) {
    const f = fixture(params)
    const report = await inspectCoreRelationships(f.db)

    assert.ok(
      report.issues.some(
        issue => issue.code === 'ACTIVE_MARKER_SCHEMA_DRIFT'
      ),
      JSON.stringify(params)
    )

    await assert.rejects(
      migration.up({ sequelize: f.db }),
      /未執行 DDL/
    )

    assert.ok(f.statements.every(s => /^SELECT/.test(s)))
  }
})