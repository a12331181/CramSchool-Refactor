// 正式出帳的明細檢查與穩定摘要。版本、收退款及作廢釋放標記不屬於不可變金額快照。
const { createHash } = require('node:crypto')
const KIND = require('../constants/tuitionBillItemKind')
const { MAX_TUITION_BILL_ITEM_AMOUNT: MAX } = require('../constants/tuitionBillLimits')
const { MAX_COURSE_PRICE } = require('../constants/courseOptions')
const { MAX_EXTRA_FEE_PRICE, MAX_EXTRA_FEE_QUANTITY } = require('../constants/extraFeeLimits')
const { readCourseCharge } = require('./tuitionChargeRules')
const { readTuitionBillDiscount } = require('./tuitionDraftRules')
const { getTaipeiMonthRange } = require('../utils/date')
const isId = value => Number.isSafeInteger(value) && value > 0
const text = value => typeof value === 'string' && value.trim() && value.length <= 255
const HEADER = ['id','StudentId','SupplementCourseId','billingMonth','studentNameSnapshot','currency','draftNo','billNo','issuedAt','totalAmount','issuedSnapshotHash','status','isExtraSupplement']
const ITEMS = ['id','TuitionBillId','CourseId','ExtraFeeId','kind','descriptionSnapshot','quantity','unitPrice','amount','reason','ActiveLeaveAttendId','sourceSnapshot']

function validateDraftForIssue(bill, items) {
  const invalid = { ok: false, code: 'DRAFT_ITEMS_REQUIRE_REVIEW' }
  if (!isId(bill.StudentId) || !getTaipeiMonthRange(bill.billingMonth) || bill.currency !== 'TWD' ||
      !text(bill.studentNameSnapshot) || !Number.isSafeInteger(bill.totalAmount) || bill.totalAmount < 0 || bill.totalAmount > MAX ||
      !items.length) return invalid
  const ids = new Set(), extras = new Set(), courses = new Set(), credits = new Set()
  let total = 0
  for (const item of items) {
    if (!isId(item.id) || ids.has(item.id) || item.TuitionBillId !== bill.id || !text(item.descriptionSnapshot) ||
        ![item.quantity,item.unitPrice,item.amount].every(Number.isSafeInteger) ||
        item.quantity < 0 || item.unitPrice < 0 || item.unitPrice > MAX || Math.abs(item.amount) > MAX) return invalid
    ids.add(item.id)
    if (item.kind === KIND.COURSE_FEE) {
      if (!readCourseCharge(item,bill.billingMonth) || courses.has(item.CourseId) ||
          (bill.SupplementCourseId != null && item.CourseId !== bill.SupplementCourseId) ||
          item.ExtraFeeId != null || item.ActiveLeaveAttendId != null || item.unitPrice > MAX_COURSE_PRICE ||
          item.amount !== item.quantity * item.unitPrice) return invalid
      courses.add(item.CourseId)
    } else if (item.kind === KIND.EXTRA_FEE) {
      if (!isId(item.ExtraFeeId) || extras.has(item.ExtraFeeId) || item.sourceSnapshot?.extraFeeId !== item.ExtraFeeId ||
          item.CourseId != null || item.ActiveLeaveAttendId != null || item.quantity < 1 || item.quantity > MAX_EXTRA_FEE_QUANTITY ||
          item.unitPrice < 1 || item.unitPrice > MAX_EXTRA_FEE_PRICE || item.amount !== item.quantity * item.unitPrice) return invalid
      extras.add(item.ExtraFeeId)
    } else if (item.kind === KIND.LEAVE_CREDIT) {
      if (!isId(item.CourseId) || item.ExtraFeeId != null || !isId(item.ActiveLeaveAttendId) || credits.has(item.ActiveLeaveAttendId) ||
          item.sourceSnapshot?.attendId !== item.ActiveLeaveAttendId || item.quantity !== 1 || item.unitPrice < 1 || item.amount !== -item.unitPrice) return invalid
      credits.add(item.ActiveLeaveAttendId)
    } else if (item.kind !== KIND.DISCOUNT) return invalid
    total += item.amount
    if (!Number.isSafeInteger(total)) return invalid
  }
  if (bill.isExtraSupplement) {
    if (bill.SupplementCourseId != null || !extras.size || courses.size || credits.size) return invalid
  } else if (!courses.size) return invalid
  const discount = readTuitionBillDiscount(items)
  if (!discount.ok) return discount
  if (total !== bill.totalAmount) return { ok:false, code:'DRAFT_TOTAL_MISMATCH' }
  return { ok:true }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])]))
  return value ?? null
}
function computeIssuedSnapshotHash(bill, items, { billNo = bill.billNo, issuedAt = bill.issuedAt } = {}) {
  // DATETIME 原欄位為秒精度，避免資料庫往返造成毫秒差異。
  const second = Math.floor(new Date(issuedAt).getTime()/1000)
  const header = [bill.id,bill.StudentId,bill.SupplementCourseId,bill.billingMonth,bill.studentNameSnapshot,bill.currency,bill.draftNo,billNo,second,bill.totalAmount]
  if (bill.isExtraSupplement) header.push('extra-supplement') // 舊版摘要格式不改動。
  const lines = [...items].sort((a,b)=>a.id-b.id).map(item => [item.id,item.TuitionBillId,item.CourseId,item.kind,item.descriptionSnapshot,item.quantity,item.unitPrice,item.amount,item.reason,item.sourceSnapshot])
  return createHash('sha256').update(JSON.stringify(canonical(['tuition-issued-v1',header,lines]))).digest('hex')
}
function inspectIssuedSnapshot(bill, items) {
  if (bill.issuedSnapshotHash == null) return 'legacy_unverified'
  if (!/^[a-f0-9]{64}$/.test(bill.issuedSnapshotHash) || !bill.issuedAt || !Number.isFinite(new Date(bill.issuedAt).getTime()) ||
      (bill.status === 'issued' && items.some(item => item.kind === KIND.LEAVE_CREDIT && (!isId(item.ActiveLeaveAttendId) || item.ActiveLeaveAttendId !== item.sourceSnapshot?.attendId))) ||
      items.some(item => item.kind === KIND.EXTRA_FEE && item.ExtraFeeId !== item.sourceSnapshot?.extraFeeId) ||
      computeIssuedSnapshotHash(bill,items) !== bill.issuedSnapshotHash) return 'mismatch'
  return 'verified'
}
// 呼叫端已鎖帳單；舊單無摘要並非已驗證，不因此改寫歷史。
async function checkIssuedSnapshot(TuitionBillItem,bill,transaction) {
  if (bill.issuedSnapshotHash == null) return 'legacy_unverified'
  const items = await TuitionBillItem.findAll({attributes:ITEMS,where:{TuitionBillId:bill.id},raw:true,transaction})
  return inspectIssuedSnapshot(bill,items)
}
module.exports = { HEADER, ITEMS, validateDraftForIssue, computeIssuedSnapshotHash, inspectIssuedSnapshot, checkIssuedSnapshot }
