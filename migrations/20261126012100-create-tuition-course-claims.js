'use strict'
module.exports = {
  async up(q) {
    // 舊帳單不推測回填；服務仍在學生及排課鎖內核對所有有效歷史快照。
    await q.sequelize.query(`CREATE TABLE \`TuitionCourseClaims\` (
      \`id\` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      \`StudentId\` INT NOT NULL,
      \`TuitionBillId\` INT NOT NULL,
      \`TuitionBillItemId\` INT NOT NULL,
      \`sourceKey\` VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      \`releasedAt\` DATETIME(3) NULL,
      \`activeMarker\` TINYINT GENERATED ALWAYS AS (CASE WHEN \`releasedAt\` IS NULL THEN 1 ELSE NULL END) STORED,
      \`createdAt\` DATETIME(3) NOT NULL,
      \`updatedAt\` DATETIME(3) NOT NULL,
      UNIQUE KEY \`uq_course_claim_active_source\` (\`StudentId\`, \`sourceKey\`, \`activeMarker\`),
      KEY \`idx_course_claim_bill\` (\`TuitionBillId\`),
      CONSTRAINT \`fk_course_claim_student\` FOREIGN KEY (\`StudentId\`) REFERENCES \`Students\` (\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT \`fk_course_claim_bill\` FOREIGN KEY (\`TuitionBillId\`) REFERENCES \`TuitionBills\` (\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT \`fk_course_claim_item\` FOREIGN KEY (\`TuitionBillItemId\`) REFERENCES \`TuitionBillItems\` (\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`)
  },
  async down() { throw Error('Course charge claims are accounting history; preserve them.') }
}
