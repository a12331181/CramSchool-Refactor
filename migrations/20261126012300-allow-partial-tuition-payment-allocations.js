'use strict'
module.exports = {
  async up(q) {
    // 同一明細可分次收款；保留外鍵所需的明細前綴索引。
    // 單一 ALTER 避免在兩個 DDL 之間暫時失去唯一性保護。
    await q.sequelize.query(`ALTER TABLE \`TuitionPaymentAllocations\`
      ADD UNIQUE KEY \`uq_tuition_payment_item_receipt\` (\`TuitionBillItemId\`, \`PaymentId\`),
      DROP INDEX \`uq_tuition_payment_bill_item\``)
  },
  async down() { throw Error('Partial payment allocations are accounting history; preserve them.') }
}
