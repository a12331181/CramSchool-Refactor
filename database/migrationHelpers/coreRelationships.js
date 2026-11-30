// 核心歷史關聯的唯讀前置檢查；所有 SQL 識別字皆由本檔靜態定義，不接受外部輸入。
const relations = [
  { table: 'Teachers', column: 'UserId', parent: 'Users', nullable: false, existing: true },
  { table: 'Courses', column: 'TeacherId', parent: 'Teachers', nullable: false, existing: true },
  { table: 'Calendars', column: 'ClassroomId', parent: 'Classrooms', nullable: true, existing: true },
  { table: 'RecordAttachments', column: 'DiaryId', parent: 'Diaries', nullable: true, existing: true, onDelete: 'CASCADE' },
  { table: 'RecordAttachments', column: 'MeetingId', parent: 'Meetings', nullable: true, existing: true, onDelete: 'CASCADE' },
  { table: 'Enrollments', column: 'StudentId', parent: 'Students', nullable: false, name: 'fk_core_enrollments_student' },
  { table: 'Enrollments', column: 'CourseId', parent: 'Courses', nullable: false, name: 'fk_core_enrollments_course' },
  { table: 'Calendars', column: 'CourseId', parent: 'Courses', nullable: true, name: 'fk_core_calendars_course' },
  { table: 'Calendars', column: 'TeacherId', parent: 'Teachers', nullable: true, name: 'fk_core_calendars_teacher' },
  { table: 'Attends', column: 'CalendarId', parent: 'Calendars', nullable: false, name: 'fk_core_attends_calendar' },
  { table: 'Attends', column: 'StudentId', parent: 'Students', nullable: false, name: 'fk_core_attends_student' },
  { table: 'Attends', column: 'EnrollmentId', parent: 'Enrollments', nullable: true, name: 'fk_core_attends_enrollment' },
  { table: 'Attends', column: 'recordedBy', parent: 'Users', nullable: true, name: 'fk_core_attends_recorder' },
  { table: 'Diaries', column: 'TeacherId', parent: 'Teachers', nullable: true, name: 'fk_core_diaries_teacher' },
  { table: 'Diaries', column: 'CourseId', parent: 'Courses', nullable: true, name: 'fk_core_diaries_course' },
  { table: 'Meetings', column: 'TeacherId', parent: 'Teachers', nullable: true, name: 'fk_core_meetings_teacher' }
]
const tables = [...new Set(relations.flatMap(row => [row.table, row.parent]))]
const enrollmentIndex = { table: 'Enrollments', name: 'uq_enrollments_active_student_course', columns: ['StudentId', 'CourseId', 'activeMarker'] }
const attendIndex = { table: 'Attends', name: 'uq_attends_calendar_student', columns: ['CalendarId', 'StudentId'] }
const teacherIndex = { table: 'Teachers', name: 'uq_teachers_user_id', columns: ['UserId'] }
const ident = value => '`' + value + '`'
const lower = value => String(value ?? '').toLowerCase()
const sameColumn = (a, b) => lower(a) === lower(b)
const restrictive = value => ['RESTRICT', 'NO ACTION'].includes(String(value).toUpperCase())
function supportedVersion(version) {
  if (typeof version !== 'string' || /mariadb/i.test(version)) return false
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
  if (!match) return false
  const [, major, minor, patch] = match.map(Number)
  return major > 8 || (major === 8 && (minor > 0 || patch >= 16))
}
function groupRows(rows, name, tableKey) {
  const groups = new Map()
  for (const row of rows) {
    const key = tableKey(row.tableName) + '\0' + lower(row[name])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return [...groups.values()].map(group => group.sort((a, b) => Number(a.ordinal) - Number(b.ordinal)))
}
function matchesUnique(group, columns) {
  return group.length === columns.length && group.every((row, index) =>
    Number(row.nonUnique) === 0 && row.subPart == null && sameColumn(row.columnName, columns[index]))
}

async function inspectCoreRelationships(db) {
  const query = async sql => (await db.query(sql))[0]
  const [server] = await query(`SELECT VERSION() AS version, DATABASE() AS databaseName,
    @@lower_case_table_names AS lowerCaseTableNames, @@session.foreign_key_checks AS sessionFK,
    @@global.foreign_key_checks AS globalFK, @@session.time_zone AS sessionTimeZone`)
  const report = { server: { version: server?.version, timeZone: server?.sessionTimeZone, lowerCaseTableNames: server?.lowerCaseTableNames }, issues: [], existing: [], additions: [] }
  const issue = (code, subject, samples) => report.issues.push({ code, subject, ...(samples ? { samples } : {}) })
  if (!server?.databaseName || !supportedVersion(server.version)) {
    issue('UNSUPPORTED_SCHEMA_SERVER', '需已選定資料庫及支援 enforced CHECK 的 MySQL 8.0.16+（MariaDB 需另外確認）')
    return report
  }
  if (Number(server.sessionFK) !== 1 || Number(server.globalFK) !== 1) {
    issue('FOREIGN_KEY_CHECKS_DISABLED', '不得關閉 foreign_key_checks')
    return report
  }
  const tableKey = name => Number(server.lowerCaseTableNames) > 0 ? lower(name) : name
  const sameTable = (a, b) => tableKey(a) === tableKey(b)
  const tableRows = await query(`SELECT TABLE_NAME AS tableName, ENGINE AS engine FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`)
  const columns = await query(`SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName, DATA_TYPE AS dataType,
    COLUMN_TYPE AS columnType, IS_NULLABLE AS isNullable, COLUMN_KEY AS columnKey, EXTRA AS extra,
    GENERATION_EXPRESSION AS generationExpression FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()`)
  const indexRows = await query(`SELECT TABLE_NAME AS tableName, INDEX_NAME AS indexName, NON_UNIQUE AS nonUnique,
    SEQ_IN_INDEX AS ordinal, COLUMN_NAME AS columnName, SUB_PART AS subPart FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()`)
  const fkRows = await query(`SELECT k.TABLE_NAME AS tableName, k.CONSTRAINT_NAME AS constraintName,
    k.ORDINAL_POSITION AS ordinal, k.COLUMN_NAME AS columnName, k.REFERENCED_TABLE_SCHEMA AS referencedSchema,
    k.REFERENCED_TABLE_NAME AS referencedTable, k.REFERENCED_COLUMN_NAME AS referencedColumn,
    r.DELETE_RULE AS deleteRule, r.UPDATE_RULE AS updateRule
    FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME IS NOT NULL`)
  const checkRows = await query(`SELECT t.TABLE_NAME AS tableName, t.CONSTRAINT_NAME AS constraintName,
    t.ENFORCED AS enforced, c.CHECK_CLAUSE AS checkClause
    FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c
      ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME
    WHERE t.TABLE_SCHEMA = DATABASE() AND t.CONSTRAINT_TYPE = 'CHECK'`)
  const findColumn = (table, column) => columns.find(row => sameTable(row.tableName, table) && sameColumn(row.columnName, column))
  const signedInt = row => row && lower(row.dataType) === 'int' && /^int(?:\(\d+\))?$/i.test(row.columnType)
  for (const table of tables) {
    if (!tableRows.some(row => sameTable(row.tableName, table) && lower(row.engine) === 'innodb')) issue('MISSING_OR_NON_INNODB_TABLE', table)
    const id = findColumn(table, 'id')
    if (!signedInt(id) || id.isNullable !== 'NO' || id.columnKey !== 'PRI') issue('INVALID_PRIMARY_ID', table + '.id')
  }
  for (const relation of relations) {
    const column = findColumn(relation.table, relation.column)
    if (!signedInt(column) || column.isNullable !== (relation.nullable ? 'YES' : 'NO')) issue('COLUMN_SCHEMA_DRIFT', relation.table + '.' + relation.column)
  }
  const marker = findColumn('Enrollments', 'activeMarker')
  const markerExpression = String(marker?.generationExpression ?? '').toLowerCase().replace(/[\s`()]/g, '').replace(/_utf8mb4\\'active\\'/g, "'active'").replace(/_[a-z0-9]+(?=')/g, '')
  if (!marker || lower(marker.dataType) !== 'tinyint' || !/stored generated/i.test(marker.extra) ||
      markerExpression !== "casewhenstatus='active'then1elsenullend") issue('ACTIVE_MARKER_SCHEMA_DRIFT', 'Enrollments.activeMarker')
  for (const [table, column] of [['Enrollments', 'status'], ['Calendars', 'status'], ['Calendars', 'startAt'], ['Calendars', 'endAt']]) {
    if (!findColumn(table, column)) issue('MISSING_AUXILIARY_COLUMN', table + '.' + column)
  }
  const indexes = groupRows(indexRows, 'indexName', tableKey)
  for (const table of tables) {
    const primary = indexes.find(group => sameTable(group[0].tableName, table) && sameColumn(group[0].indexName, 'PRIMARY'))
    if (!primary || !matchesUnique(primary, ['id'])) issue('PRIMARY_INDEX_SCHEMA_DRIFT', table + '.PRIMARY')
  }
  for (const index of [enrollmentIndex, attendIndex]) {
    const found = indexes.find(group => sameTable(group[0].tableName, index.table) && sameColumn(group[0].indexName, index.name))
    if (!found || !matchesUnique(found, index.columns)) issue('EXISTING_UNIQUE_SCHEMA_DRIFT', index.table + '.' + index.name)
    else report.existing.push({ kind: 'unique', table: index.table, name: index.name })
  }
  const teacherIndexes = indexes.filter(group => sameTable(group[0].tableName, teacherIndex.table))
  const namedTeacherIndex = teacherIndexes.find(group => sameColumn(group[0].indexName, teacherIndex.name))
  if (namedTeacherIndex && !matchesUnique(namedTeacherIndex, teacherIndex.columns)) issue('INDEX_NAME_CONFLICT', teacherIndex.name)
  const existingTeacherUnique = teacherIndexes.find(group => matchesUnique(group, teacherIndex.columns))
  if (existingTeacherUnique) report.existing.push({ kind: 'unique', table: teacherIndex.table, name: existingTeacherUnique[0].indexName })
  else report.additions.push({ kind: 'unique', table: teacherIndex.table, name: teacherIndex.name, columns: teacherIndex.columns })

  const fks = groupRows(fkRows, 'constraintName', tableKey)
  for (const relation of relations) {
    const subject = relation.table + '.' + relation.column
    const matching = fks.filter(group => sameTable(group[0].tableName, relation.table) && group.some(row => sameColumn(row.columnName, relation.column)))
    const correct = group => group.length === 1 && sameTable(group[0].referencedSchema, server.databaseName) &&
      sameTable(group[0].referencedTable, relation.parent) && sameColumn(group[0].referencedColumn, 'id') &&
      (relation.onDelete === 'CASCADE' ? String(group[0].deleteRule).toUpperCase() === 'CASCADE' : restrictive(group[0].deleteRule)) && restrictive(group[0].updateRule)
    if (matching.length) {
      if (matching.some(group => !correct(group))) issue('FOREIGN_KEY_SCHEMA_DRIFT', subject)
      else report.existing.push({ kind: 'foreignKey', table: relation.table, column: relation.column, names: matching.map(group => group[0].constraintName) })
    } else if (relation.existing) issue('MISSING_EXISTING_FOREIGN_KEY', subject)
    else if (fks.some(group => sameColumn(group[0].constraintName, relation.name))) issue('FOREIGN_KEY_NAME_CONFLICT', relation.name)
    else report.additions.push({ kind: 'foreignKey', table: relation.table, name: relation.name, column: relation.column, parent: relation.parent })
  }
  const ownerCheck = checkRows.find(row => sameTable(row.tableName, 'RecordAttachments') && sameColumn(row.constraintName, 'ck_record_owner'))
  const normalizedCheck = String(ownerCheck?.checkClause ?? '').toLowerCase().replace(/[\s`()]/g, '').replace('!=', '<>')
  if (ownerCheck?.enforced !== 'YES' || !['diaryidisnull<>meetingidisnull', 'meetingidisnull<>diaryidisnull', 'isnulldiaryid<>isnullmeetingid', 'isnullmeetingid<>isnulldiaryid'].includes(normalizedCheck)) issue('RECORD_OWNER_CHECK_DRIFT', 'RecordAttachments.ck_record_owner')
  else report.existing.push({ kind: 'check', table: 'RecordAttachments', name: 'ck_record_owner' })
  // Schema 異常時不再查未知欄位或猜測修復方式。
  if (report.issues.length) return report

  const sample = async (code, subject, sql) => {
    const rows = await query(sql)
    if (rows.length) issue(code, subject, rows)
  }
  await sample('DUPLICATE_TEACHER_USER', 'Teachers.UserId', `SELECT UserId AS userId, COUNT(*) AS recordCount FROM Teachers
    GROUP BY UserId HAVING COUNT(*) > 1 ORDER BY UserId LIMIT 10`)
  for (const relation of relations) {
    await sample('ORPHAN_REFERENCE', relation.table + '.' + relation.column,
      `SELECT c.id AS id, c.${ident(relation.column)} AS referenceId FROM ${ident(relation.table)} c
       LEFT JOIN ${ident(relation.parent)} p ON p.id = c.${ident(relation.column)}
       WHERE c.${ident(relation.column)} IS NOT NULL AND p.id IS NULL ORDER BY c.id LIMIT 10`)
  }
  await sample('ACTIVE_MARKER_DATA_DRIFT', 'Enrollments.activeMarker', `SELECT id FROM Enrollments
    WHERE NOT (activeMarker <=> CASE WHEN status = 'active' THEN 1 ELSE NULL END) ORDER BY id LIMIT 10`)
  await sample('ATTEND_ENROLLMENT_MISMATCH', 'Attends.EnrollmentId', `SELECT a.id FROM Attends a
    JOIN Enrollments e ON e.id = a.EnrollmentId JOIN Calendars c ON c.id = a.CalendarId
    WHERE NOT (e.StudentId <=> a.StudentId) OR NOT (e.CourseId <=> c.CourseId) ORDER BY a.id LIMIT 10`)
  await sample('INVALID_FORMAL_SESSION', 'Calendars', `SELECT id FROM Calendars WHERE status IS NOT NULL AND
    (status NOT IN ('scheduled','completed','cancelled') OR CourseId IS NULL OR TeacherId IS NULL OR startAt IS NULL OR endAt IS NULL OR startAt >= endAt)
    ORDER BY id LIMIT 10`)
  await sample('INVALID_RECORD_OWNER', 'RecordAttachments', `SELECT id FROM RecordAttachments
    WHERE (DiaryId IS NULL) = (MeetingId IS NULL) ORDER BY id LIMIT 10`)
  return report
}

function alterStatements(additions) {
  // 僅接受前置檢查中定義的約束，不接受使用者自訂 SQL/識別字。
  const grouped = new Map()
  for (const addition of additions) {
    let clause
    if (addition.kind === 'unique' && addition.table === teacherIndex.table && addition.name === teacherIndex.name &&
        Array.isArray(addition.columns) && addition.columns.length === 1 && addition.columns[0] === 'UserId') {
      clause = `ADD UNIQUE INDEX ${ident(teacherIndex.name)} (${ident('UserId')})`
    } else {
      const relation = relations.find(row => !row.existing && addition.kind === 'foreignKey' && row.name === addition.name && row.table === addition.table && row.column === addition.column && row.parent === addition.parent)
      if (!relation) throw Error('Unknown core relationship addition')
      clause = `ADD CONSTRAINT ${ident(relation.name)} FOREIGN KEY (${ident(relation.column)}) REFERENCES ${ident(relation.parent)} (\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT`
    }
    if (!grouped.has(addition.table)) grouped.set(addition.table, [])
    grouped.get(addition.table).push(clause)
  }
  return [...grouped].map(([table, clauses]) => `ALTER TABLE ${ident(table)} ${clauses.join(', ')}`)
}
module.exports = { relations, tables, enrollmentIndex, attendIndex, teacherIndex, supportedVersion, inspectCoreRelationships, alterStatements }
