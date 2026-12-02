'use strict'
module.exports = {
  async up(q, S) {
    const { resolutionVersion } = await q.describeTable('MakeupAttempts')
    if (!resolutionVersion) await q.addColumn('MakeupAttempts', 'resolutionVersion', { type: S.INTEGER, allowNull: true })
    else if (!/^int(?:\(\d+\))?$/i.test(resolutionVersion.type) || resolutionVersion.allowNull !== true) throw Error('Unexpected MakeupAttempts.resolutionVersion definition.')
  },
  async down() { throw Error('Makeup correction evidence must be preserved.') }
}
