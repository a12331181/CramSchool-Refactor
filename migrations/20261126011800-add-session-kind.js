'use strict'
module.exports = {
  async up(q, S) {
    require('../utils/workforceUtc').assertWorkforceUtc(q.sequelize)
    const { sessionKind } = await q.describeTable('Calendars')
    if (!sessionKind) await q.addColumn('Calendars', 'sessionKind', { type: S.ENUM('regular','standalone_makeup'), allowNull: false, defaultValue: 'regular' })
    else if (String(sessionKind.type).replace(/\s/g,'').toLowerCase() !== "enum('regular','standalone_makeup')" || sessionKind.allowNull !== false || sessionKind.defaultValue !== 'regular') throw Error('Unexpected Calendars.sessionKind definition.')
  },
  async down() { throw Error('Session kind distinguishes free makeup from billable lessons; preserve evidence.') }
}
