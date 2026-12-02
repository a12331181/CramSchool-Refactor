'use strict'
module.exports = {
  async up(q) {
    // 主單 slot 0；額外費用草稿 slot -1；課程草稿使用真實正數課程 ID；正式補單不占草稿位置。
    await q.sequelize.query(`ALTER TABLE \`TuitionBills\`
      ADD COLUMN \`isExtraSupplement\` BOOLEAN NOT NULL DEFAULT FALSE,
      MODIFY COLUMN \`activeMarker\` INT GENERATED ALWAYS AS (
        CASE WHEN \`status\`='void' THEN NULL
             WHEN \`isExtraSupplement\`=1 THEN CASE WHEN \`status\`='draft' THEN -1 ELSE NULL END
             WHEN \`SupplementCourseId\` IS NULL THEN 0
             WHEN \`status\`='draft' THEN \`SupplementCourseId\` ELSE NULL END
      ) STORED,
      ADD CONSTRAINT \`ck_tuition_extra_supplement_scope\` CHECK (\`isExtraSupplement\` IN (0,1) AND (\`isExtraSupplement\`=0 OR \`SupplementCourseId\` IS NULL))`)
  },
  async down() { throw Error('Extra-only supplements are accounting history; preserve them.') }
}
