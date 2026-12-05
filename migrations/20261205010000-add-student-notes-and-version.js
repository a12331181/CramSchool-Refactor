'use strict'

// Single ALTER avoids a partially applied three-column change on MySQL.
module.exports = {
  async up(q) {
    await q.sequelize.query(`ALTER TABLE Students
      ADD COLUMN teachingNote TEXT NULL,
      ADD COLUMN administrativeNote TEXT NULL,
      ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 0`)
  },
  async down(q) {
    // Development rollback only. Production requires a verified backup first.
    await q.sequelize.query(`ALTER TABLE Students
      DROP COLUMN teachingNote,
      DROP COLUMN administrativeNote,
      DROP COLUMN version`)
  }
}
