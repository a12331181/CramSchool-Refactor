'use strict'
module.exports = {
  async up(q, S) {
    await q.addColumn('MakeupLessons', 'unexcusedApproved', { type: S.BOOLEAN, allowNull: false, defaultValue: false })
  },
  async down() { throw Error('Preserve explicit unexcused makeup approvals.') }
}
