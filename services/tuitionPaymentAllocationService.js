// 核對收款明細分攤，並在同一交易內記錄入帳項目。

const { Op } = require('sequelize')

const { TuitionPaymentAllocation, Payment } = require('../models')

const TUITION_BILL_ITEM_KIND = require('../constants/tuitionBillItemKind')
const { MAX_PAYMENT_ITEMS } = require('../constants/tuitionPayment')

function buildPayableItems(items, totalAmount) {
  const payableItems = []
  let savedTotal = 0
  let grossTotal = 0

  for (const item of [...items].sort((a, b) => a.id - b.id)) {
    if (!Number.isSafeInteger(item.amount)) return null
    savedTotal += item.amount
    if (item.kind === TUITION_BILL_ITEM_KIND.LEAVE_CREDIT || item.kind === TUITION_BILL_ITEM_KIND.DISCOUNT) {
      if (item.amount >= 0) return null
      continue
    }
    if (![TUITION_BILL_ITEM_KIND.COURSE_FEE, TUITION_BILL_ITEM_KIND.EXTRA_FEE].includes(item.kind) || item.amount < 0) return null
    if (item.amount === 0) continue
    grossTotal += item.amount

    if (payableItems.length >= MAX_PAYMENT_ITEMS) return null
    payableItems.push({ itemId: item.id, description: item.descriptionSnapshot, grossAmount: item.amount })
  }

  if (
    !Number.isSafeInteger(savedTotal) || !Number.isSafeInteger(grossTotal) ||
    savedTotal !== totalAmount || grossTotal < totalAmount || items.length === 0
  ) return null

  if (grossTotal === 0) return []

  // 按出帳明細順序用原價比例分配整單折抵；累計取整確保各項淨額加總等於帳單總額。
  let grossSoFar = 0n
  let netSoFar = 0n
  const total = BigInt(totalAmount)
  const gross = BigInt(grossTotal)
  return payableItems.map(item => {
    grossSoFar += BigInt(item.grossAmount)
    const next = grossSoFar * total / gross
    const amount = Number(next - netSoFar)
    netSoFar = next
    return { ...item, amount }
  })
}

function findAllocations(paymentIds, billItemIds, transaction) {
  const references = []
  if (paymentIds.length > 0) references.push({ PaymentId: { [Op.in]: paymentIds } })
  if (billItemIds.length > 0) references.push({ TuitionBillItemId: { [Op.in]: billItemIds } })

  return references.length > 0
    ? TuitionPaymentAllocation.findAll({
        attributes: ['id', 'PaymentId', 'TuitionBillItemId', 'amount'],
        where: { [Op.or]: references },
        include: [{model:Payment,attributes:['TuitionBillId','TuitionId','TuitionPaymentGroupId','isPaid','correctedAt','correctedBy','correctionReason'],required:false}],
        raw: true, nest:true,
        transaction
      })
    : []
}

async function getAllocationState(input, transaction) {
  const allocations = await findAllocations(
    input.payments.map(payment => payment.id),
    input.items.map(item => item.id),
    transaction
  )
  return summarizeAllocationState(input, allocations)
}

async function getAllocationStates(inputByBillId, transaction) {
  const paymentOwners = new Map()
  const itemOwners = new Map()
  const allocationsByBillId = new Map()

  for (const [billId, { items, payments }] of inputByBillId) {
    allocationsByBillId.set(billId, [])
    for (const payment of payments) paymentOwners.set(payment.id, billId)
    for (const item of items) itemOwners.set(item.id, billId)
  }

  const allocations = await findAllocations([...paymentOwners.keys()], [...itemOwners.keys()], transaction)
  for (const allocation of allocations) {
    const paymentBillId = paymentOwners.get(allocation.PaymentId)
    const itemBillId = itemOwners.get(allocation.TuitionBillItemId)
    if (paymentBillId !== undefined) allocationsByBillId.get(paymentBillId).push(allocation)
    // A cross-bill link must fail reconciliation on both sides.
    if (itemBillId !== undefined && itemBillId !== paymentBillId) {
      allocationsByBillId.get(itemBillId).push(allocation)
    }
  }

  return new Map([...inputByBillId].map(([billId, input]) => [
    billId, summarizeAllocationState(input, allocationsByBillId.get(billId))
  ]))
}

function summarizeAllocationState({ items, payments, paymentStatus }, allocations) {
  const itemIds = new Set(items.map(item=>item.id))
  // 保留已更正收款的分配實體；只排除具有完整更正證據且確屬本帳單的紀錄。
  allocations = allocations.filter(row => {
    const source = row.Payment
    return !(source && (source.isPaid === false || source.isPaid === 0) && source.correctedAt &&
      Number.isFinite(new Date(source.correctedAt).getTime()) && Number.isSafeInteger(source.correctedBy) && source.correctedBy > 0 &&
      typeof source.correctionReason === 'string' && source.correctionReason.trim() && source.TuitionId === null &&
      source.TuitionPaymentGroupId === null && source.TuitionBillId === paymentStatus.billId && itemIds.has(row.TuitionBillItemId))
  })
  if (allocations.length === 0 && payments.length > 0) {
    return { ok: true, itemized: false, reason: 'LEGACY_UNALLOCATED_PAYMENT' }
  }

  const invalid = { ok: false, code: 'PAYMENT_ALLOCATIONS_REQUIRE_REVIEW' }
  const payableItems = buildPayableItems(items, paymentStatus.totalAmount)
  if (!payableItems) return allocations.length > 0 ? invalid : { ok: true, itemized: false, reason: 'NO_PAYMENT_ITEMS' }

  const itemsById = new Map(payableItems.map(item => [item.itemId, item]))
  const paidByItemId = new Map()
  const allocatedByPayment = new Map(payments.map(payment => [payment.id, 0]))
  const seenIds = new Set()
  const seenPairs = new Set()
  for (const allocation of allocations) {
    const item = itemsById.get(allocation.TuitionBillItemId)
    const pair = `${allocation.PaymentId}:${allocation.TuitionBillItemId}`
    if (
      !Number.isSafeInteger(allocation.id) || allocation.id < 1 || seenIds.has(allocation.id) || seenPairs.has(pair) ||
      !allocatedByPayment.has(allocation.PaymentId) || !item ||
      !Number.isSafeInteger(allocation.amount) || allocation.amount <= 0
    ) return invalid
    seenIds.add(allocation.id)
    seenPairs.add(pair)
    const rows = paidByItemId.get(item.itemId) ?? []
    rows.push({ itemId: item.itemId, description: item.description, paymentId: allocation.PaymentId, allocationId: allocation.id, amount: allocation.amount })
    paidByItemId.set(item.itemId, rows)
    allocatedByPayment.set(allocation.PaymentId, allocatedByPayment.get(allocation.PaymentId) + allocation.amount)
  }

  if (payments.some(payment => allocatedByPayment.get(payment.id) !== payment.amount)) return invalid
  const balances = payableItems.map(item => {
    const receipts = paidByItemId.get(item.itemId) ?? []
    const paidAmount = receipts.reduce((sum, row) => sum + row.amount, 0)
    return { ...item, receipts, paidAmount, remainingAmount: item.amount - paidAmount }
  })
  if (balances.some(item => !Number.isSafeInteger(item.paidAmount) || item.remainingAmount < 0)) return invalid
  if (balances.reduce((sum, item) => sum + item.remainingAmount, 0) !== paymentStatus.remainingAmount) return invalid

  return {
    ok: true,
    itemized: true,
    hasAdjustments: payableItems.some(item => item.amount !== item.grossAmount),
    items: balances
  }
}

// 固定依明細 ID 遞增使用尚未繳清的淨額，不重分配已保存的舊收款。
function allocatePartialPayment(items, amount) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return null
  let remaining = amount
  const selected = []
  for (const item of [...items].sort((a, b) => a.itemId - b.itemId)) {
    if (!Number.isSafeInteger(item.remainingAmount) || item.remainingAmount < 0) return null
    const part = Math.min(remaining, item.remainingAmount)
    if (part > 0) selected.push({ itemId: item.itemId, amount: part })
    remaining -= part
  }
  return remaining === 0 ? selected : null
}

function createAllocations(paymentId, items, transaction) {
  if (items.length === 0) return
  return TuitionPaymentAllocation.bulkCreate(items.map(item => ({
    PaymentId: paymentId,
    TuitionBillItemId: item.itemId,
    amount: item.amount
  })), { transaction })
}

module.exports = {
  MAX_PAYMENT_ITEMS,
  buildPayableItems,
  summarizeAllocationState,
  allocatePartialPayment,
  getAllocationState,
  getAllocationStates,
  createAllocations
}
