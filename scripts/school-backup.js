// 備份 MySQL、校務附件及頭像；停止寫入後執行，跨 DB/檔案不是原子交易。
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { getStorageConfig, getDatabaseConfig } = require('../config/runtime')

function within(parent, child) {
  const rel = path.relative(parent, child)
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))
}

function overlap(a, b) {
  return within(a, b) || within(b, a)
}

// 路徑可能尚不存在；解析既有父目錄，避免以 symlink 別名繞過隔離檢查。
function canonical(file) {
  const absolute = path.resolve(file)
  if (fs.existsSync(absolute)) return fs.realpathSync(absolute)
  const parent = path.dirname(absolute)
  return path.join(canonical(parent), path.basename(absolute))
}

function mysql(tool, args, loginPath, input, capture = false) {
  const command = tool === 'mysql' ? process.env.MYSQL_BIN || tool : process.env.MYSQLDUMP_BIN || tool
  const result = spawnSync(command, ['--login-path=' + loginPath, ...args], {
    stdio: [input ?? 'ignore', capture ? 'pipe' : 'ignore', 'inherit'],
    encoding: 'utf8', windowsHide: true
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(tool + ' 未正常完成。')
  return result.stdout
}

async function inventory(base, sub = '') {
  const rows = []
  for (const name of fs.readdirSync(path.join(base, sub)).sort()) {
    const relative = sub ? sub + '/' + name : name
    const file = path.join(base, relative)
    const info = fs.lstatSync(file)
    if (relative === 'manifest.json') {
      if (!info.isFile()) throw Error('校驗清單必須為一般檔案。')
      continue
    }
    if (info.isDirectory()) rows.push(...(await inventory(base, relative)))
    else if (info.isFile()) {
      const hash = createHash('sha256')
      for await (const block of fs.createReadStream(file)) hash.update(block)
      rows.push({ path: relative, bytes: info.size, sha256: hash.digest('hex') })
    } else throw Error('備份包含無法驗證的連結或檔案。')
  }
  return rows
}

function assertAbsent(file) {
  // lstat 也能辨識 dangling symlink。
  try { fs.lstatSync(file) } catch (error) { if (error.code === 'ENOENT') return; throw error }
  throw Error('請使用全新的目錄：' + file)
}

async function main() {
  const [action, folderArg, database, uploadArg] = process.argv.slice(2)
  if (!['backup', 'restore'].includes(action) || !folderArg || !/^[a-zA-Z0-9_]+$/.test(database || '') ||
    (action === 'restore' && !uploadArg)) throw Error('用法：node scripts/school-backup.js backup 備份目錄 資料庫 或 restore 備份目錄 空資料庫 新頭像目錄')
  const db = getDatabaseConfig()
  const { uploadDir, tempDir } = getStorageConfig()
  const loginPath = process.env.CRAMSCHOOL_MYSQL_LOGIN_PATH
  if (!loginPath || !/^[a-zA-Z0-9_-]+$/.test(loginPath)) throw Error('請設定專用 CRAMSCHOOL_MYSQL_LOGIN_PATH 並確認其實際 MySQL 主機及權限。')
  const uploadRoot = canonical(uploadDir)
  const base = path.resolve(folderArg)
  const realBase = canonical(base)
  const sql = path.join(base, 'school.sql')
  const uploads = path.join(base, 'upload')
  if (overlap(realBase, uploadRoot) || overlap(realBase, canonical(tempDir))) throw Error('備份目錄不得與上傳或暫存目錄重疊。')
  if (action === 'backup') {
    if (database !== db.database) throw Error('備份資料庫必須與目前 DB_NAME 相同。')
    assertAbsent(base)
    if (fs.existsSync(uploadDir)) {
      if (!fs.lstatSync(uploadDir).isDirectory()) throw Error('上傳根目錄必須是實體目錄。')
      await inventory(uploadDir)
    }
    fs.mkdirSync(base, { mode: 0o700 })
    try {
      mysql('mysqldump', [
        '--single-transaction', '--quick', '--hex-blob', '--no-tablespaces', '--set-gtid-purged=OFF',
        '--result-file=' + sql, database
      ], loginPath)
      if (!fs.statSync(sql).isFile() || fs.statSync(sql).size === 0) throw Error('SQL dump 不存在或為空。')
      fs.chmodSync(sql, 0o600)
      if (fs.existsSync(uploadDir)) fs.cpSync(uploadDir, uploads, { recursive: true, errorOnExist: true, force: false })
      else fs.mkdirSync(uploads, { mode: 0o700 })
      const files = await inventory(base)
      fs.writeFileSync(path.join(base, 'manifest.json'), JSON.stringify({ version: 1, files }, null, 2), { flag: 'wx', mode: 0o600 })
      console.log('備份完成，已記錄 ' + files.length + ' 個檔案的校驗值。')
    } catch (error) {
      throw Error('備份未完成，請保留檢查或移除不完整目錄後另行備份。' + error.message)
    }
    return
  }
  if (database === db.database) throw Error('禁止還原到目前 App 的 DB_NAME；請使用獨立空資料庫。')
  if (!fs.lstatSync(base).isDirectory() || !fs.lstatSync(sql).isFile() || !fs.statSync(sql).size ||
    !fs.lstatSync(uploads).isDirectory() || !fs.lstatSync(path.join(base, 'manifest.json')).isFile()) throw Error('備份結構不完整。')
  const meta = JSON.parse(fs.readFileSync(path.join(base, 'manifest.json'), 'utf8'))
  if (meta.version !== 1 || JSON.stringify(meta.files) !== JSON.stringify(await inventory(base))) throw Error('備份內容與校驗清單不符。')
  const destination = path.resolve(uploadArg)
  const realDestination = canonical(destination)
  if (overlap(realDestination, realBase) || overlap(realDestination, uploadRoot) || overlap(realDestination, canonical(tempDir))) throw Error('還原頭像目錄不得與備份或現行檔案目錄重疊。')
  assertAbsent(destination)
  // 只允許獨立空 schema，另檢查 routines/events，避免誤匯入既有業務 DB。
  const query = `SELECT (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='${database}') + (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA='${database}') + (SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA='${database}')`
  if (mysql('mysql', ['--batch', '--skip-column-names', database, '--execute=' + query], loginPath, undefined, true).trim() !== '0') throw Error('請使用已建立的空資料庫。')
  // 先複製檔案，失敗則尚未開始 SQL 匯入；SQL 失敗仍可能留下部分資料。
  try {
    fs.cpSync(uploads, destination, { recursive: true, errorOnExist: true, force: false })
    const input = fs.openSync(sql, 'r')
    try { mysql('mysql', [database], loginPath, input) } finally { fs.closeSync(input) }
  } catch (error) {
    throw Error('還原未完成，目標 DB 或頭像目錄可能有部分資料；勿直接重試或覆蓋。' + error.message)
  }
  console.log('已還原至 ' + database + '，頭像已放入指定目錄。')
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
