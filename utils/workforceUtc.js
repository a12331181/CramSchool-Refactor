// DATETIME(3) 欄位由 Sequelize 依連線時區讀寫；不可只確認 OS 時區。
function assertWorkforceUtc(sequelize) {
  const options = sequelize.options
  if (options?.timezone !== '+00:00' || (options.dialectOptions?.timezone !== undefined && options.dialectOptions.timezone !== '+00:00')) {
    throw Error('UTC database timezone required for teacher workforce records.')
  }
}
module.exports = { assertWorkforceUtc }
