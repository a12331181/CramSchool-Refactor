// 只重試已確認回滾的純資料庫寫入；不得在 callback 呼叫外部服務。
const { setTimeout: sleep } = require('node:timers/promises')
const { randomInt } = require('node:crypto')

const MAX_ATTEMPTS = 3
const RETRYABLE_CODES = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'])

function driverCode(error) {
  // Sequelize DatabaseError 包裝 MySQL driver error。不可使用訊息字串猜測。
  return (error?.original ?? error?.parent ?? error)?.code
}

function isRetryableLockError(error) {
  return RETRYABLE_CODES.has(driverCode(error))
}

class TransactionOutcomeError extends Error {
  constructor(phase, cause, rollbackError) {
    super(`Transaction ${phase} failed; outcome requires review.`, { cause })
    this.name = 'TransactionOutcomeError'
    this.phase = phase
    if (rollbackError) this.rollbackError = rollbackError
  }
}

// 此處刻意使用 unmanaged transaction：需確認 rollback() 成功或 InnoDB 已完整回滾才能重試。
// Sequelize 6 managed transaction 不提供回滾成功的公開結果。
// callback 必須回傳 { ok: boolean, ... }，不得自行 commit/rollback 或保留跨次 ORM instance。
async function runWriteTransaction(sequelize, options, work, { wait = sleep } = {}) {
  if (typeof work !== 'function' || options?.transaction || options?.readOnly) {
    throw new TypeError('A standalone write transaction is required.')
  }
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    // 開始交易失敗不重試；不猜測連線或交易狀態。
    const transaction = await sequelize.transaction(options ?? {})
    let result
    try {
      result = await work(transaction)
      if (typeof result?.ok !== 'boolean') throw new TypeError('Write transaction requires a Result.')
    } catch (error) {
      try {
        // MySQL InnoDB 1213 已回滾整筆交易；ORM 若已結束該交易，不重複 rollback。
        // 1205 僅保證失敗 statement 回滾，不能用 finished 標記當作整筆回滾證據。
        const serverRolledBack = sequelize.getDialect?.() === 'mysql' &&
          driverCode(error) === 'ER_LOCK_DEADLOCK' && transaction.finished === 'rollback'
        if (!serverRolledBack) await transaction.rollback()
      } catch (rollbackError) {
        throw new TransactionOutcomeError('rollback', error, rollbackError)
      }
      if (!isRetryableLockError(error) || attempt === MAX_ATTEMPTS) throw error
      // 短暫指數退避與 jitter；每次重建交易及重新讀取業務資料。
      await wait(25 * 2 ** (attempt - 1) + randomInt(0, 26))
      continue
    }
    if (!result.ok) {
      try {
        await transaction.rollback()
      } catch (error) {
        throw new TransactionOutcomeError('rollback', error)
      }
      return result
    }
    try {
      await transaction.commit()
    } catch (error) {
      // COMMIT 可能已在伺服器成功；不可 rollback 或重送寫入來猜測結果。
      throw new TransactionOutcomeError('commit', error)
    }
    return result
  }
}

module.exports = { runWriteTransaction, isRetryableLockError, TransactionOutcomeError }
