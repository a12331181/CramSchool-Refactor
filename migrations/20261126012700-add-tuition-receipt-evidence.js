'use strict'
module.exports={
  async up(q){
    // 舊資料不填入假造方式、操作人或請求識別碼。若 DDL 中斷請核對兩張表，不可重跑猜測。
    await q.sequelize.query(`ALTER TABLE \`Payments\`
      ADD COLUMN \`paymentMethod\` VARCHAR(8) NULL,
      ADD COLUMN \`paymentNote\` VARCHAR(255) NULL,
      ADD COLUMN \`recordedBy\` INT NULL,
      ADD COLUMN \`requestKey\` CHAR(36) NULL,
      ADD COLUMN \`requestDigest\` CHAR(64) NULL,
      ADD UNIQUE KEY \`uq_payment_request_key\` (\`requestKey\`),
      ADD CONSTRAINT \`fk_payment_recorded_by\` FOREIGN KEY (\`recordedBy\`) REFERENCES \`Users\` (\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT`)
    await q.sequelize.query(`ALTER TABLE \`TuitionPaymentGroups\`
      ADD COLUMN \`paymentMethod\` VARCHAR(8) NULL,
      ADD COLUMN \`recordedBy\` INT NULL,
      ADD CONSTRAINT \`fk_payment_group_recorded_by\` FOREIGN KEY (\`recordedBy\`) REFERENCES \`Users\` (\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT`)
  },
  async down(){throw Error('Receipt evidence is accounting history; preserve it.')}
}
