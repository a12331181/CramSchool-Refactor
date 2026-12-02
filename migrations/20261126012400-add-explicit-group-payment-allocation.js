'use strict'
module.exports = {
  async up(q, S) {
    await q.addColumn('TuitionPaymentGroups', 'explicitAllocation', { type:S.BOOLEAN, allowNull:false, defaultValue:false })
  },
  async down() { throw Error('Explicit group allocations are accounting history; preserve them.') }
}
