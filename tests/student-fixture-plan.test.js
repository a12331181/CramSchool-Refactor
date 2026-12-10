'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { students,courses,bills,lessons } = require('./fixtures/student-data')

test('student fixture exercises nonempty workspace, course and billing deep pages', () => {
  assert.equal(students.find(s=>s.status===1).key,'A')
  assert.equal(students.find(s=>s.status===2).key,'B')
  for (const [key,attendance,billCount,issuedCount] of [['A',160,25,3],['B',45,5,1]]) {
    const own = courses.filter(c=>c.student===key)
    const dates = own.flatMap(lessons)
    assert.equal(dates.length,attendance)
    assert.equal(new Set(dates).size,attendance)
    const invoices = bills.filter(b=>b.student===key)
    assert.equal(invoices.length,billCount)
    assert.equal(invoices.filter(b=>b.issued).length,issuedCount)
    assert.equal(new Set(invoices.map(b=>b.month)).size,billCount)
    assert.ok(invoices.every(b=>dates.some(d=>d.startsWith(b.month))))
  }
  assert.equal(lessons(courses[0]).length,125)
  assert.ok(lessons(courses[0]).slice(100,120).length===20)
  assert.ok(bills.filter(b=>b.student==='A').slice(20,40).length===5)
})

const { ensureEmpty } = require('../scripts/student-fixture-preflight')

function preflight(overrides = {}) {
  const tables = { SequelizeMeta: [{ name: 'migration' }], accountwrites: [{ id: 1 }], schedulewrites: [{ id: 1 }], Students: [], ...overrides }
  const transaction = {}
  const sequelize = { async query(sql, options) {
    assert.equal(options.transaction, transaction)
    if (sql.startsWith('SHOW FULL TABLES')) {
      return [Object.keys(tables).filter(name => tables[name] !== null).map(name => ({ table: name, type: 'BASE TABLE' }))]
    }
    const match = sql.match(/`([a-zA-Z0-9_]+)` LIMIT ([12])$/)
    assert.ok(match, `Unexpected SQL: ${sql}`)
    return [tables[match[1]].slice(0, Number(match[2]))]
  } }
  return ensureEmpty(sequelize, transaction)
}

test('migration-created write locks are allowed (including Windows table names)', async () => {
  await preflight()
  await preflight({ accountwrites: null, schedulewrites: null, AccountWrites: [{ id: 1 }], ScheduleWrites: [{ id: '1' }] })
})

test('missing or malformed lock rows and tables are rejected', async () => {
  for (const rows of [[], [{ id: 2 }], [{ id: 1 }, { id: 2 }]]) {
    await assert.rejects(preflight({ accountwrites: rows }), /UNEXPECTED_LOCK_ROWS:accountwrites/)
    await assert.rejects(preflight({ schedulewrites: rows }), /UNEXPECTED_LOCK_ROWS:schedulewrites/)
  }
  await assert.rejects(preflight({ accountwrites: null }), /MISSING_LOCK_TABLE:accountwrites/)
  await assert.rejects(preflight({ schedulewrites: null }), /MISSING_LOCK_TABLE:schedulewrites/)
})

test('business rows and unknown lock-like tables are still rejected', async () => {
  await assert.rejects(preflight({ Students: [{ id: 1 }] }), /NONEMPTY_TABLE:Students/)
  await assert.rejects(preflight({ ScheduleWriteLocks: [{ id: 1 }] }), /NONEMPTY_TABLE:ScheduleWriteLocks/)
})


const { COURSE_PRICE, monthlyPricingType, monthlyPricingFailure } = require('./fixtures/student-data')

test('fixture selects the supplied canonical monthly type without guessing', () => {
  const types = { MONTHLY: 'opaque-monthly-value', PER_LESSON: 'opaque-lesson-value' }
  assert.equal(monthlyPricingType(types, 100000), types.MONTHLY)
  for (const bad of [null, {}, { MONTHLY: 'same', PER_LESSON: 'same' }, { MONTHLY: 1, PER_LESSON: 'lesson' }]) {
    assert.throws(()=>monthlyPricingType(bad,100000), /COURSE_PRICING_CONTRACT/)
  }
  assert.throws(()=>monthlyPricingType(types, COURSE_PRICE-1), /COURSE_PRICING_CONTRACT/)
})

test('monthly fixture validates exact charges, calendar counts and review evidence', () => {
  const type = 'opaque-monthly-value'
  const expected = [{id:1,lessonCount:5},{id:2,lessonCount:1}]
  const result = () => ({ok:true,totalAmount:1200,items:expected.map(({id,lessonCount})=>({CourseId:id,quantity:1,unitPrice:600,amount:600,sourceSnapshot:{billingType:type,billableCount:lessonCount,calendars:Array.from({length:lessonCount},()=>({})),reviewItems:[]}}))})
  assert.equal(monthlyPricingFailure(result(),expected,type),null)
  assert.equal(monthlyPricingFailure({ok:false,code:'DRAFT_REQUIRES_REVIEW'},expected,type),'PRICING_RULE_REJECTED')
  for (const [mutate,code] of [
    [r=>r.items.pop(),'ITEM_COUNT_MISMATCH'],
    [r=>r.totalAmount=0,'TOTAL_MISMATCH'],
    [r=>r.items[1].CourseId=1,'COURSE_SET_MISMATCH'],
    [r=>r.items[0].quantity=5,'MONTHLY_AMOUNT_MISMATCH'],
    [r=>r.items[0].sourceSnapshot.billingType='wrong','SESSION_SNAPSHOT_MISMATCH'],
    [r=>r.items[0].sourceSnapshot.calendars.pop(),'SESSION_SNAPSHOT_MISMATCH'],
    [r=>r.items[0].sourceSnapshot.reviewItems.push({code:'NO_BILLABLE_CALENDARS'}),'UNEXPECTED_REVIEW_ITEMS']
  ]) { const r=result();mutate(r);assert.equal(monthlyPricingFailure(r,expected,type),code) }
})
