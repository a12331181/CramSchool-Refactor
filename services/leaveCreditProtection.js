const { isStandaloneMakeup } = require('../utils/sessionKind')
const KIND = require('../constants/tuitionBillItemKind')
const isId = id => Number.isSafeInteger(id) && id > 0

// 呼叫端必須先取得 ScheduleWrites；關課後保留已核准的折抵，但不可撤銷其使用關聯。
async function canReleaseLeaveCredits({ Attend, Calendar, Course }, studentId, items, transaction) {
  const locked = { transaction, lock: transaction.LOCK.UPDATE, raw: true }
  for (const item of items) {
    const id = item.ActiveLeaveAttendId
    if (item.kind !== KIND.LEAVE_CREDIT || !isId(id) || item.sourceSnapshot?.attendId !== id) return false
    const attend = await Attend.findByPk(id, locked)
    if (!attend || attend.StudentId !== studentId || attend.status !== 'excused') return false
    const calendar = await Calendar.findByPk(attend.CalendarId, locked)
    if (!calendar || isStandaloneMakeup(calendar) || !isId(calendar.CourseId)) return false
    const course = await Course.findByPk(calendar.CourseId, locked)
    if (Number(course?.isActive) !== 1) return false
  }
  return true
}

// 已有其他有效帳單引用來源帳單時，禁止直接作廢；不推測缺漏的來源快照。
async function hasDependentLeaveCredits({ TuitionBill, TuitionBillItem }, Op, bill, transaction) {
  const rows = await TuitionBillItem.findAll({
    attributes: ['id', 'sourceSnapshot'],
    where: { TuitionBillId: { [Op.ne]: bill.id }, ActiveLeaveAttendId: { [Op.ne]: null } },
    include: [{ model: TuitionBill, attributes: [], required: true,
      where: { StudentId: bill.StudentId, status: { [Op.in]: ['draft', 'issued'] } } }],
    raw: true, transaction
  })
  return rows.some(row => !isId(row.sourceSnapshot?.sourceBillId) || row.sourceSnapshot.sourceBillId === bill.id)
}

module.exports = { canReleaseLeaveCredits, hasDependentLeaveCredits }
