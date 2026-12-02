// 讀取學生所有有效正式帳單的來源，不能只看目標計費月份。
const { Op } = require('sequelize')
const { TuitionBill, TuitionBillItem } = require('../models')
const KIND = require('../constants/tuitionBillItemKind')
const STATUS = require('../constants/tuitionBillStatus')
const { excludeIssuedCourseFees } = require('./tuitionChargeRules')
const { HEADER, ITEMS, inspectIssuedSnapshot } = require('./tuitionIssuedSnapshotRules')

async function getIssuedCourseFees({ studentId }, transaction) {
  const bills = await TuitionBill.findAll({ attributes: HEADER,
    where: { StudentId: studentId, status: STATUS.ISSUED }, raw: true, transaction })
  if (!bills.length) return []
  const items = await TuitionBillItem.findAll({ attributes: ITEMS,
    where: { TuitionBillId: { [Op.in]: bills.map(bill => bill.id) } }, raw: true, transaction })
  const byBill = new Map(bills.map(bill => [bill.id, []]))
  for (const item of items) byBill.get(item.TuitionBillId)?.push(item)
  const results = []
  for (const bill of bills) {
    const rows = byBill.get(bill.id)
    // 被破壞的正式快照不得當成未出帳；阻止新增收費，等待人工核對。
    if (!rows.length || inspectIssuedSnapshot(bill, rows) === 'mismatch') return [{ CourseId: null }]
    results.push(...rows.filter(item => item.kind === KIND.COURSE_FEE)
      .map(item => ({ ...item, TuitionBill: { billingMonth: bill.billingMonth } })))
  }
  return results
}
module.exports = { getIssuedCourseFees, excludeIssuedCourseFees }
