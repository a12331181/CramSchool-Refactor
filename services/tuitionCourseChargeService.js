// 讀取學生所有有效正式帳單的來源，不能只看目標計費月份。
const { TuitionBill, TuitionBillItem } = require('../models')
const KIND = require('../constants/tuitionBillItemKind')
const STATUS = require('../constants/tuitionBillStatus')
const { excludeIssuedCourseFees } = require('./tuitionChargeRules')

async function getIssuedCourseFees({ studentId }, transaction) {
  return TuitionBillItem.findAll({
    attributes: ['CourseId', 'quantity', 'sourceSnapshot'],
    where: { kind: KIND.COURSE_FEE },
    include: [{ model: TuitionBill, attributes: ['billingMonth'],
      where: { StudentId: studentId, status: STATUS.ISSUED }, required: true }],
    raw: true, nest: true, transaction
  })
}
module.exports = { getIssuedCourseFees, excludeIssuedCourseFees }
