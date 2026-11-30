// 排課寫入、選課異動及補課安排先取得同一列鎖，再讀取業務資料。
async function lockScheduleWrites(sequelize, transaction) {
  const [rows] = await sequelize.query('SELECT id FROM ScheduleWrites WHERE id = 1 FOR UPDATE', { transaction })
  if (rows.length !== 1 || Number(rows[0].id) !== 1) throw new Error('Schedule write lock is missing.')
}
module.exports = { lockScheduleWrites }
