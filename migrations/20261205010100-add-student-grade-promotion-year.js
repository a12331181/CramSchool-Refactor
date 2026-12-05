'use strict'
module.exports = {
  async up(q) { await q.sequelize.query('ALTER TABLE Students ADD COLUMN lastGradePromotionSchoolYear SMALLINT UNSIGNED NULL') },
  // Development rollback only; preserve recorded years via backup before production rollback.
  async down(q) { await q.sequelize.query('ALTER TABLE Students DROP COLUMN lastGradePromotionSchoolYear') }
}
