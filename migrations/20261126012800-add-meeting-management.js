'use strict'
module.exports = {
  async up(q, S) {
    require('../utils/workforceUtc').assertWorkforceUtc(q.sequelize)
    await q.sequelize.query(`ALTER TABLE Meetings
      ADD COLUMN organizerId INT NULL,
      ADD COLUMN version INT NOT NULL DEFAULT 0,
      ADD COLUMN deletedAt DATETIME(3) NULL,
      ADD CONSTRAINT fk_meeting_organizer FOREIGN KEY (organizerId) REFERENCES Users(id) ON DELETE RESTRICT ON UPDATE RESTRICT`)
    await q.createTable('MeetingParticipants', {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      MeetingId: { type: S.INTEGER, allowNull: false, references: { model: 'Meetings', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
      UserId: { type: S.INTEGER, allowNull: false, references: { model: 'Users', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }
    }, { engine: 'InnoDB', uniqueKeys: { uq_meeting_participant: { fields: ['MeetingId', 'UserId'] } } })
    await q.addColumn('RecordAttachments', 'retiredAt', { type: S.DATE(3), allowNull: true })
  },
  async down() { throw Error('Meeting history must be preserved.') }
}
