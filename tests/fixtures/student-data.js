'use strict'

// Fixed historical data. No real names, addresses, photos or random lesson dates.
const TAG = 'TEST01-v1'
const COURSE_PRICE = 600
const students = [
  { key: 'A', status: 1 }, { key: 'B', status: 2 },
  { key: 'C', status: 1 }, { key: 'D', status: 1 }, { key: 'E', status: 2 }
]
const months = Array.from({ length: 25 }, (_, i) =>
  new Date(Date.UTC(2024, i, 1)).toISOString().slice(0, 7))
const courses = [
  { key: 'A1', student: 'A', teacher: 0, room: 0, months, days: [1,2,3,4,5], activeEnrollment: true },
  { key: 'A2', student: 'A', teacher: 1, room: 1, months, days: [7] },
  { key: 'A3', student: 'A', teacher: 0, room: 0, months: months.slice(-10), days: [9] },
  { key: 'B1', student: 'B', teacher: 0, room: 0, months: months.slice(0,5), days: [11,12,13,14,15,16] },
  { key: 'B2', student: 'B', teacher: 1, room: 1, months: months.slice(0,5), days: [18,19,20] }
]
const bills = [
  ...months.map((month,i) => ({ student:'A', month, issued:i<3 })),
  ...months.slice(0,5).map((month,i) => ({ student:'B', month, issued:i===0 }))
]
function lessons(course) {
  return course.months.flatMap(month => course.days.map(day => `${month}-${String(day).padStart(2,'0')}`))
}
// The fixture uses the real monthly type, never translated or guessed strings.
function monthlyPricingType(types, maxPrice) {
  if (typeof types?.MONTHLY !== 'string' || !types.MONTHLY.trim() ||
      typeof types.PER_LESSON !== 'string' || !types.PER_LESSON.trim() ||
      types.MONTHLY === types.PER_LESSON || !Number.isSafeInteger(maxPrice) || maxPrice < COURSE_PRICE) {
    throw new Error('COURSE_PRICING_CONTRACT')
  }
  return types.MONTHLY
}

function monthlyPricingFailure(result, expected, type) {
  if (!result?.ok) return 'PRICING_RULE_REJECTED'
  if (!Array.isArray(result.items) || result.items.length !== expected.length || !expected.length) return 'ITEM_COUNT_MISMATCH'
  if (result.totalAmount !== expected.length * COURSE_PRICE) return 'TOTAL_MISMATCH'
  const byId = new Map(result.items.map(item=>[item.CourseId,item]))
  if (byId.size !== expected.length) return 'COURSE_SET_MISMATCH'
  for (const {id,lessonCount} of expected) {
    const item = byId.get(id)
    if (!item) return 'COURSE_SET_MISMATCH'
    if (item.quantity !== 1 || item.unitPrice !== COURSE_PRICE || item.amount !== COURSE_PRICE) return 'MONTHLY_AMOUNT_MISMATCH'
    const snapshot = item.sourceSnapshot
    if (snapshot?.billingType !== type || snapshot.billableCount !== lessonCount ||
        !Array.isArray(snapshot.calendars) || snapshot.calendars.length !== lessonCount) return 'SESSION_SNAPSHOT_MISMATCH'
    if (!Array.isArray(snapshot.reviewItems) || snapshot.reviewItems.length) return 'UNEXPECTED_REVIEW_ITEMS'
  }
  return null
}
module.exports = { TAG, COURSE_PRICE, students, courses, bills, lessons, monthlyPricingType, monthlyPricingFailure }
