'use strict'
module.exports = {
  async up(q) {
    require('../utils/workforceUtc').assertWorkforceUtc(q.sequelize)
    await q.sequelize.query(`ALTER TABLE Diaries
      ADD COLUMN CalendarId INT NULL,
      ADD COLUMN version INT NOT NULL DEFAULT 0,
      ADD COLUMN deletedAt DATETIME(3) NULL,
      ADD COLUMN activeDiaryMarker TINYINT GENERATED ALWAYS AS (CASE WHEN CalendarId IS NOT NULL AND deletedAt IS NULL THEN 1 ELSE NULL END) STORED,
      ADD UNIQUE KEY uq_diary_active_session (CalendarId, activeDiaryMarker),
      ADD CONSTRAINT fk_diary_calendar FOREIGN KEY (CalendarId) REFERENCES Calendars(id) ON DELETE RESTRICT ON UPDATE RESTRICT`)
  },
  async down() { throw Error('Diary history must be preserved.') }
}
