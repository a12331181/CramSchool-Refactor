const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const script = path.resolve(__dirname, '../scripts/school-backup.js')
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'school-backup-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const upload = path.join(root, 'photos')
  fs.mkdirSync(upload)
  fs.writeFileSync(path.join(upload, 'a.png'), 'fake-photo')
  const cli = path.join(root, 'fake mysql.cjs')
  fs.writeFileSync(cli, `#!/usr/bin/env node
const fs = require('node:fs'); const args = process.argv.slice(2);
fs.appendFileSync(process.env.CLI_LOG, JSON.stringify(args)+'\\n');
const dump = args.find(a=>a.startsWith('--result-file='));
if(dump){fs.writeFileSync(dump.slice(14),'-- test dump');process.exit(Number(process.env.DUMP_EXIT||0))}
if(args.some(a=>a.startsWith('--execute='))){console.log(process.env.DB_COUNT||'0');process.exit(0)}
fs.readFileSync(0);process.exit(Number(process.env.IMPORT_EXIT||0))
`, { mode: 0o700 })
  // A shebang script is not a native executable on Windows. Run only this
  // synthetic CLI via the current Node binary; production still invokes the
  // configured MySQL executable with shell:false. No shell or real DB is used.
  const launcher = path.join(root, 'mock-cli-launcher.cjs')
  fs.writeFileSync(launcher, `const cp = require('node:child_process')
const spawn = cp.spawnSync
cp.spawnSync = (command, args, options) => {
  if (command !== process.env.MYSQL_BIN || command !== process.env.MYSQLDUMP_BIN) {
    throw new Error('Unexpected executable in backup test: ' + command)
  }
  return spawn(process.execPath, [command, ...args], options)
}
`)
  const log = path.join(root, 'cli.log')
  const env = { ...process.env, NODE_ENV: 'test', CRAMSCHOOL_ENV: 'test', DB_NAME: 'school_test', DB_HOST: 'localhost', DB_USER: 'test', DB_PASSWORD: 'fake', UPLOAD_DIR: upload, CRAMSCHOOL_MYSQL_LOGIN_PATH: 'test', MYSQL_BIN: cli, MYSQLDUMP_BIN: cli, CLI_LOG: log }
  const run = (args, extra = {}) => spawnSync(process.execPath, ['--require', launcher, script, ...args], { env: { ...env, ...extra }, encoding: 'utf8' })
  return { root, upload, log, run, base: path.join(root, 'backup'), destination: path.join(root, 'restored') }
}
function assertSucceeded(result) {
  assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout)
}
test('backup and restore with mock CLI preserve files and checksum', t => {
  const f = fixture(t)
  assertSucceeded(f.run(['backup', f.base, 'school_test']))
  assertSucceeded(f.run(['restore', f.base, 'school_restore', f.destination]))
  assert.equal(fs.readFileSync(path.join(f.destination, 'a.png'), 'utf8'), 'fake-photo')
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.base, 'manifest.json'))).files.length, 2)
})
test('reject wrong DB, overlap and symlink source before invoking CLI', t => {
  const f = fixture(t)
  assert.notEqual(f.run(['backup', f.base, 'other']).status, 0)
  assert.notEqual(f.run(['backup', path.join(f.upload, 'backup'), 'school_test']).status, 0)
  fs.symlinkSync(path.join(f.upload, 'a.png'), path.join(f.upload, 'link'))
  assert.notEqual(f.run(['backup', f.base, 'school_test']).status, 0)
  assert.equal(fs.existsSync(f.log), false)
})
test('reject tampering, live DB, nonempty DB, and overlapping destination', t => {
  const f = fixture(t)
  assertSucceeded(f.run(['backup', f.base, 'school_test']))
  assert.notEqual(f.run(['restore', f.base, 'school_test', f.destination]).status, 0)
  assert.notEqual(f.run(['restore', f.base, 'school_restore', path.join(f.base, 'new')]).status, 0)
  assert.notEqual(f.run(['restore', f.base, 'school_restore', f.destination], { DB_COUNT: '1' }).status, 0)
  assert.equal(fs.existsSync(f.destination), false)
  fs.appendFileSync(path.join(f.base, 'school.sql'), 'tampered')
  assert.notEqual(f.run(['restore', f.base, 'school_restore', f.destination]).status, 0)
  assert.equal(fs.readFileSync(f.log, 'utf8').trim().split('\n').length, 2)
})
test('failed dump has no manifest; failed import is reported as partial', t => {
  const f = fixture(t)
  const failed = path.join(f.root, 'failed')
  assert.notEqual(f.run(['backup', failed, 'school_test'], { DUMP_EXIT: '1' }).status, 0)
  assert.equal(fs.existsSync(path.join(failed, 'manifest.json')), false)
  assertSucceeded(f.run(['backup', f.base, 'school_test']))
  const result = f.run(['restore', f.base, 'school_restore', f.destination], { IMPORT_EXIT: '1' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /部分資料/)
  assert.equal(fs.existsSync(f.destination), true)
})
