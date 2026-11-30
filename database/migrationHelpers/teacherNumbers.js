const { isTeacherNumber, isLegacyTeacherNumber } = require('../../utils/teacherNumber')
const { supportedVersion } = require('./coreRelationships')

function inspectNumberRows(rows, width) {
  const issues = [], expected = new Map(), owners = new Map()
  for (const row of rows) {
    const { id, userNo } = row
    if (userNo === null) continue
    if (Number(row.teacherCount) !== 1) { issues.push({ code: 'NOT_UNIQUE_TEACHER', id }); continue }
    const validOld = isLegacyTeacherNumber(userNo)
    if (!validOld && !(width === 11 && isTeacherNumber(userNo))) { issues.push({ code: 'INVALID_NUMBER', id }); continue }
    const canonical = validOld ? 'T' + userNo : userNo
    if (owners.has(canonical)) issues.push({ code: 'NUMBER_COLLISION', ids: [owners.get(canonical), id] })
    else owners.set(canonical, id)
    expected.set(id, canonical)
  }
  return { issues, expected }
}
async function inspectTeacherNumbers(db, transaction) {
  const select = async sql => (await db.query(sql, { transaction }))[0]
  const [server] = await select('SELECT VERSION() AS version')
  if (!supportedVersion(server?.version)) throw Error('教師編號 Migration 僅支援已確認的 MySQL 8.0.16 以上版本。')
  const cols = await select(`SELECT DATA_TYPE AS dataType, CHARACTER_MAXIMUM_LENGTH AS width, IS_NULLABLE AS nullable,
    COLUMN_DEFAULT AS defaultValue, CHARACTER_SET_NAME AS charset, COLLATION_NAME AS collation, EXTRA AS extra, COLUMN_COMMENT AS comment
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) = 'users' AND COLUMN_NAME = 'userNo'`)
  const column = cols[0]
  const width = Number(column?.width)
  if (cols.length !== 1 || column.dataType !== 'char' || ![10, 11].includes(width) || column.nullable !== 'YES' || column.defaultValue !== null || column.extra !== '' || column.comment !== '' || ![column.charset, column.collation].every(v => typeof v === 'string' && /^[a-zA-Z0-9_]+$/.test(v))) throw Error('Users.userNo Schema 與預期不符，停止轉換。')
  const indexes = await select(`SELECT INDEX_NAME AS indexName, NON_UNIQUE AS nonUnique, SEQ_IN_INDEX AS ordinal, COLUMN_NAME AS columnName, SUB_PART AS subPart
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) = 'users'`)
  const unique = indexes.filter(i => i.indexName === 'uq_users_user_no')
  if (unique.length !== 1 || Number(unique[0].nonUnique) !== 0 || Number(unique[0].ordinal) !== 1 || unique[0].columnName !== 'userNo' || unique[0].subPart !== null) throw Error('教師編號唯一索引不符合預期，停止轉換。')
  const rows = await select(`SELECT u.id, u.userNo, (SELECT COUNT(*) FROM Teachers t WHERE t.UserId = u.id) AS teacherCount
    FROM Users u WHERE u.userNo IS NOT NULL ORDER BY u.id`)
  const report = inspectNumberRows(rows, width)
  return { ...report, width, column, rows }
}
module.exports = { inspectNumberRows, inspectTeacherNumbers }
