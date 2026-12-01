const { createHash } = require('node:crypto')
// 獨立連線持有 named lock，不將可能殘留鎖的連線交回 ORM pool。
function jobLockName(database, job) {
  return 'school-job:' + createHash('sha256').update(JSON.stringify([database, job])).digest('hex').slice(0, 52)
}
function createJobLock({ database, connect }) {
  return async (job, work) => {
    const name = jobLockName(database, job)
    const connection = await connect()
    let acquired = false, uncertain = false
    try {
      let rows
      try { [rows] = await connection.query({ 
        sql: 'SELECT GET_LOCK(?, 0) AS acquired', timeout: 5000 }, 
        [name]
      )}
      catch (error) { uncertain = true; throw error }
      if (rows?.[0]?.acquired === 0) return { acquired: false }
      if (rows?.[0]?.acquired !== 1) { uncertain = true; throw Error('Job lock acquisition unconfirmed.') }
      acquired = true
      await work()
      return { acquired: true }
    } finally {
      try {
        if (acquired) {
          const [rows] = await connection.query(
            { sql: 'SELECT RELEASE_LOCK(?) AS released', timeout: 5000 },
            [name]
          )
          if (rows?.[0]?.released !== 1) throw Error('Job lock release unconfirmed.')
        }
        if (uncertain) connection.destroy()
        else await connection.end()
      } catch {
        connection.destroy()
        // 釋放失敗表示執行結果需核對，不把原 handler 的 RetryableJobError 傳出去。
        throw Error('Job lock cleanup failed; review durable job state.')
      }
    }
  }
}
module.exports = { createJobLock, jobLockName }
