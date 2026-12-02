'use strict'
module.exports = {
  async up(q,S) {
    // 只保護今後正式出帳的快照，不對過去帳單偽造出帳時的摘要。
    await q.addColumn('TuitionBills','issuedSnapshotHash',{ type:S.CHAR(64), allowNull:true })
  },
  async down() { throw Error('Issued snapshot hashes are historical accounting evidence; preserve them.') }
}
