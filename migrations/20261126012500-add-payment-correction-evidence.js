'use strict'
module.exports = {
  async up(q) {
    await q.sequelize.query(`ALTER TABLE \`Payments\`
      ADD COLUMN \`correctedAt\` DATETIME(3) NULL,
      ADD COLUMN \`correctedBy\` INT NULL,
      ADD COLUMN \`correctionReason\` VARCHAR(255) NULL,
      ADD CONSTRAINT \`fk_payment_corrected_by\` FOREIGN KEY (\`correctedBy\`) REFERENCES \`Users\` (\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT`)
  },
  async down() { throw Error('Payment corrections are accounting history; preserve them.') }
}
