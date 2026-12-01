// 所有補償新增/變更入口先取得 ScheduleWrites，再讀取同一原始缺課。
function compensationState(attend, { makeup, review, credit } = {}) {
  const makeupReserved = Boolean(makeup && makeup.state !== 'closed')
  const creditApproved = Boolean(review?.decision === 'approved' && review.attendVersion === attend.version)
  const creditReserved = Boolean(credit || creditApproved)
  return { makeupReserved, creditApproved, creditReserved, conflict: makeupReserved && creditReserved }
}

async function readCompensation(models, attend, transaction, { makeup } = {}) {
  const query = { transaction, raw: true }
  const [current, review, credit] = await Promise.all([
    makeup === undefined ? models.MakeupLesson.findOne({ ...query, where: { AttendId: attend.id } }) : makeup,
    models.TuitionLeaveReview.findOne({ ...query, where: { AttendId: attend.id }, order: [['id', 'DESC']] }),
    models.TuitionBillItem.findOne({ ...query, where: { ActiveLeaveAttendId: attend.id }, attributes: ['id', 'TuitionBillId'] })
  ])
  return { ...compensationState(attend, { makeup: current, review, credit }), makeup: current, review, credit }
}
module.exports = { compensationState, readCompensation }
