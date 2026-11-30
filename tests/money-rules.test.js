const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { MAX_UNIT_PRICE, MAX_TRANSACTION_AMOUNT } = require('../constants/money')
const { MAX_COURSE_PRICE, COURSE_TYPES } = require('../constants/courseOptions')
const { MAX_PAYMENT_AMOUNT, MAX_REFUND_AMOUNT } = require('../constants/tuitionPayment')
const { parseExtraFeePrice } = require('../utils/extraFeePrice')
const KIND = require('../constants/tuitionBillItemKind')
function loadService(name, models, dependencies) {
  const id = require.resolve('../services/' + name)
  delete require.cache[id]
  const original = Module._load
  Module._load = function (request, parent, ...rest) {
    if (parent?.filename === id) {
      if (request === '../models') return models
      if (request === 'sequelize') return {}
      if (Object.hasOwn(dependencies, request)) return dependencies[request]
    }
    return original.call(this, request, parent, ...rest)
  }
  try { return require(id) } finally { Module._load = original; delete require.cache[id] }
}
const transaction = { LOCK: { UPDATE: 'UPDATE', SHARE: 'SHARE' } }
const sequelize = { transaction: fn => fn(transaction) }
function courseFixture() {
  const writes = []
  const course = { id: 1, type: COURSE_TYPES.MONTHLY, TeacherId: 2, isActive: true, price: 8000,
    update: async (v, o) => { assert.equal(o.transaction, transaction); writes.push(v) } }
  const service = loadService('courseService', { sequelize, Course: { findByPk: async () => course } },
    { './referenceNumberService': {}, './teacherService': {} })
  const update = (extra) => service.updateCourse(1, { time: '60', type: course.type, teacherId: 2, price: 8000, ...extra })
  return { update, writes }
}
function billFixture({ total = 250000, fee = 100000, items = [{ id: 1, kind: KIND.COURSE_FEE, amount: total, unitPrice: 50000, quantity: 5 }] } = {}) {
  const writes = []
  const bill = { id: 1, status: 'draft', version: 0, totalAmount: total, update: async v => writes.push(v) }
  const service = loadService('tuitionBillService', { sequelize, TuitionBill: { findByPk: async () => bill },
    TuitionBillItem: { findAll: async () => items, findOne: async () => null, create: async v => { writes.push(v); return { id: 2 } } },
    AuditLog: { create: async v => writes.push(v) }, ExtraFee: { findByPk: async () => ({ name: '教材', price: fee }) } },
    Object.fromEntries(['referenceNumberService', 'tuitionCourseChargeService', 'tuitionPaymentAllocationService', 'tuitionPaymentStateService', 'tuitionPricingService', 'tuitionRefundService', 'tuitionReportService'].map(s => ['./' + s, {}])))
  return { service, writes, discount: amount => service.setTuitionBillDraftDiscount({ billId: 1, billVersion: 0, actorId: 1, amount, reason: '優惠' }),
    extra: quantity => service.addTuitionBillExtraFee({ billId: 1, billVersion: 0, extraFeeId: 1, quantity }) }
}
test('unit price is distinct from signed INT transaction bounds', () => {
  assert.equal(MAX_COURSE_PRICE, 100000); assert.equal(MAX_UNIT_PRICE, 100000)
  assert.equal(MAX_TRANSACTION_AMOUNT, 2147483647); assert.equal(MAX_PAYMENT_AMOUNT, MAX_TRANSACTION_AMOUNT); assert.equal(MAX_REFUND_AMOUNT, MAX_TRANSACTION_AMOUNT)
  assert.equal(parseExtraFeePrice('100000'), 100000)
  for (const v of ['0', '100001', '1.5', '1e2']) assert.throws(() => parseExtraFeePrice(v))
})
test('same billing type accepts free course and rejects out of range unit price', async () => {
  const f = courseFixture(); assert.equal((await f.update({ price: 0 })).ok, true); assert.equal(f.writes[0].price, 0)
  assert.equal((await f.update({ price: 100001 })).code, 'INVALID_PRICE'); assert.equal(f.writes.length, 1)
})
test('billing type switch requires separate explicit new price, including zero', async () => {
  const f = courseFixture(); const type = COURSE_TYPES.PER_LESSON
  assert.equal((await f.update({ type })).code, 'INVALID_PRICE'); assert.equal(f.writes.length, 0)
  assert.equal((await f.update({ type, changedTypePrice: 0 })).ok, true); assert.equal(f.writes[0].price, 0)
  assert.equal((await f.update({ type, changedTypePrice: 100001 })).code, 'INVALID_PRICE')
})
test('discount over 100000 is allowed through actual locked bill total; zero remainder valid', async () => {
  const f = billFixture(); const r = await f.discount(250000); assert.equal(r.ok, true); assert.equal(r.totalAmount, 0); assert.equal(f.writes[0].amount, -250000)
})
test('excess discount or unrepresentable amount leaves bill unchanged', async () => {
  const f = billFixture(); assert.equal((await f.discount(250001)).code, 'DISCOUNT_EXCEEDS_DRAFT_TOTAL'); assert.equal((await f.discount(MAX_TRANSACTION_AMOUNT + 1)).code, 'INVALID_DISCOUNT_AMOUNT'); assert.deepEqual(f.writes, [])
})
test('extra fee quantity can yield subtotal above 100000 but unit and total remain bounded', async () => {
  const f = billFixture(); assert.equal((await f.extra(2)).ok, true); assert.equal(f.writes[0].amount, 200000); assert.equal(f.writes[1].totalAmount, 450000)
  const bad = billFixture({ fee: 100001 }); assert.equal((await bad.extra(1)).code, 'EXTRA_FEE_UNAVAILABLE'); assert.deepEqual(bad.writes, [])
  const overflow = billFixture({ total: MAX_TRANSACTION_AMOUNT }); assert.equal((await overflow.extra(1)).code, 'INVALID_AMOUNT'); assert.deepEqual(overflow.writes, [])
})
