const { getCalendarConfig } = require('../config/runtime')

async function main() {
  const config = getCalendarConfig()
  if (!config.enabled) {
    console.log('Google 日曆同步尚未啟用。')
    return
  }
  const { sequelize } = require('../models')
  try {
    const { synchronize } = require('../services/googleCalendarService')
    const result = await synchronize(config)
    console.log(result.busy ? '已有同步作業正在執行。' :
      '已更新 ' + result.updated + ' 堂，內容相同 ' + result.unchanged + ' 堂。')
  } finally {
    await sequelize.close()
  }
}

main().catch(error => {
  console.error('日曆同步未完成。請核對環境、授權、網路和日曆設定後重試。', error.response?.status || error.code || '')
  process.exitCode = 1
})
