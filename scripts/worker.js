const { getDatabaseConfig, getMysqlCompatibilityFlags } = require('../config/runtime')
const { runWorker } = require('../jobs/runner')
const { createJobLock } = require('../jobs/mysqlLock')
const jobs = require('../jobs/registry')

async function main(args = process.argv.slice(2)) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--once')) throw Error('Expected no arguments or --once.')
  const config = getDatabaseConfig()
  const controller = new AbortController()
  const stop = () => controller.abort()
  const log = event => process.stdout.write(JSON.stringify({ component: 'worker', at: new Date().toISOString(), ...event }) + '\n')
  const withLock = createJobLock({ database: config.database, connect: () => require('mysql2/promise').createConnection({ flags: getMysqlCompatibilityFlags(),
    host: config.host, port: config.port, user: config.username, password: config.password, database: config.database,
    timezone: config.timezone, connectTimeout: 5000
  }) })
  process.on('SIGINT', stop); process.on('SIGTERM', stop)
  try {
    const results = await runWorker({ jobs, withLock, log, signal: controller.signal, once: args[0] === '--once' })
    return results.some(result => result.status === 'failed') ? 1 : 0
  } finally {
    process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop)
    // Handler 後續若使用 ORM，必須關閉已載入的連線池；空 registry 不建立 DB 連線。
    const modelPath = require.resolve('../models')
    if (require.cache[modelPath]?.exports?.sequelize) await require.cache[modelPath].exports.sequelize.close()
  }
}
if (require.main === module) main().then(code => { process.exitCode = code }).catch(() => {
  process.stderr.write('worker: execution failed; check environment and durable job state.\n')
  process.exitCode = 1
})
module.exports = { main }
