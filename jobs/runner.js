// 每輪依序執行已註冊工作；僅允許明確保證可重試的失敗立即重跑。
const { setTimeout: sleep } = require('node:timers/promises')
const { randomInt } = require('node:crypto')
const INTERVAL_MS = 60_000
const MAX_ATTEMPTS = 3
class RetryableJobError extends Error {
  constructor() { super('Job can safely be retried.'); this.name = 'RetryableJobError' }
}
function validateJobs(jobs) {
  if (!Array.isArray(jobs)) throw new TypeError('Job registry must be an array.')
  const names = new Set()
  for (const job of jobs) {
    if (typeof job?.name !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/.test(job.name) || job.name.length > 48 || typeof job.run !== 'function' || names.has(job.name)) throw new TypeError('Invalid or duplicate job registration.')
    names.add(job.name)
  }
}
async function runCycle({ jobs, withLock, log, signal, wait = sleep, jitter = () => randomInt(0, 251) }) {
  validateJobs(jobs)
  const results = []
  for (const job of jobs) {
    if (signal?.aborted) break
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (signal?.aborted) break
      try {
        // 業務 handler 必須具備持久化去重能力；named lock 不等同 exactly-once。
        const outcome = await withLock(job.name, () => job.run({ signal }))
        const status = outcome.acquired ? 'completed' : 'busy'
        const result = { job: job.name, status, attempt }
        results.push(result); log(result)
        break
      } catch (error) {
        const retry = error instanceof RetryableJobError && attempt < MAX_ATTEMPTS && !signal?.aborted
        // 不記錄原始錯誤、SQL、個資或業務 payload；業務工作另保存合法稽核。
        const result = { job: job.name, status: retry ? 'retry' : 'failed', attempt }
        log(result)
        if (!retry) { results.push(result); break }
        try { await wait(250 * 2 ** (attempt - 1) + jitter(), undefined, { signal }) }
        catch (error) { if (signal?.aborted) break; throw error }
      }
    }
  }
  return results
}
async function runWorker({ jobs, withLock, log, signal, once = false, wait = sleep, now = Date.now }) {
  validateJobs(jobs)
  if (!jobs.length) { log({ status: 'no-jobs' }); return [] }
  while (!signal?.aborted) {
    const started = now()
    const results = await runCycle({ jobs, withLock, log, signal, wait })
    if (once) return results
    if (signal?.aborted) break
    // 每輪至少相隔一分鐘；較慢的工作完成後才開下一輪，不重疊亦不堆積 timer。
    try { await wait(Math.max(0, INTERVAL_MS - Math.max(0, now() - started)), undefined, { signal }) }
    catch (error) { if (signal?.aborted) break; throw error }
  }
  return []
}
module.exports = { RetryableJobError, validateJobs, runCycle, runWorker, INTERVAL_MS }
