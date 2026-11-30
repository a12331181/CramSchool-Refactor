'use strict'
const { assertEnrollmentUtc } = require('../services/courseSessionEnrollmentRules')
module.exports = {
  async up(q, S) {
    // 不回填歷史日期的虛構時間。DDL 不具交易原子性，允許安全續跑。
    assertEnrollmentUtc(q.sequelize)
    const fields = await q.describeTable('Enrollments')
    for (const field of ['startsAt', 'endsAt']) {
      if (!fields[field]) await q.addColumn('Enrollments', field, { type: S.DATE(3), allowNull: true })
      else if (!/^DATETIME\(3\)$/i.test(fields[field].type) || fields[field].allowNull !== true) throw new Error(`Unexpected Enrollments.${field} definition.`)
    }
  },
  async down() { throw new Error('Enrollment effective time history must be preserved; restore a verified backup.') }
}
