// 提供收退費對帳清單與 CSV 匯出。

const responses = require('../constants/messages/tuitionCashflow')
const { CASHFLOW_PAGE_SIZE } = require('../constants/pagination')
const { CASH_KIND } = require('../constants/tuitionCashflow')

const { getTuitionCashflow } = require('../services/tuitionCashflowService')

const { getTaipeiDate } = require('../utils/date')
const { getPageOffset, getPagination, getPaginationLinks } = require('../utils/pagination')
const { formatReferenceLabel } = require('../utils/referenceLabel')
const {paymentMethodText}=require('../utils/tuitionReceiptEvidence')
const { buildCashflowCsv } = require('../utils/tuitionCashflowCsv')

const CASHFLOW_URL = '/cramschool/tuition/cashflow'
const CSV_URL = '/cramschool/tuition/cashflow.csv'
const amountFormat = new Intl.NumberFormat('zh-TW')
const REVIEW_LABELS = responses.reviewLabels

function formatAmount(amount) {
  if (!Number.isSafeInteger(amount)) return '—'
  return `${amount < 0 ? '-' : ''}NT$ ${amountFormat.format(Math.abs(amount))}`
}

function toDisplayRow(row) {
  const isRefund = row.kind === CASH_KIND.REFUND
  return {
    methodText:paymentMethodText(row.paymentMethod),
    kindText: isRefund ? '退費' : row.paymentGroupId ? '合併收款' : '收款',
    id: row.id,
    documentNo: row.billId ? (row.billNo || `#${row.billId}`) : null,
    paymentGroupUrl: row.paymentGroupId ? `/cramschool/tuition/payment-groups/${row.paymentGroupId}` : null,
    groupBillCount: row.billIds?.length,
    billUrl: row.billAvailable
      ? `/cramschool/tuition/bills/${row.billId}#${isRefund ? 'refund-heading' : 'payment-summary-heading'}`
      : null,
    billingMonth: row.billingMonth ?? '—',
    studentName: formatReferenceLabel(row.studentNo, row.studentName),
    date: row.date || '未記錄',
    amountText: formatAmount(row.amount),
    reviewText: REVIEW_LABELS[row.review]
  }
}

function parseRequestedMonth(req) {
  return req.query.cashMonth ?? getTaipeiDate().slice(0, 7)
}

const tuitionCashflowController = {
  getCashflow: async (req, res) => {
    const cashMonth = parseRequestedMonth(req)
    const viewData = {
      formAction: CASHFLOW_URL,
      cashMonth: typeof cashMonth === 'string' ? cashMonth : ''
    }
    res.set('Cache-Control', 'no-store')
    const view = req.query.view ?? 'verified'
    if (view !== 'verified' && view !== 'review') {
      return res.status(400).render('tuition/cashflow', { ...viewData, error: responses.invalidCashflowFilter })
    }
    const listPage = getPageOffset(req.query.page, CASHFLOW_PAGE_SIZE)
    if (!listPage) {
      return res.status(400).render('tuition/cashflow', { ...viewData, error: responses.invalidCashflowPage })
    }
    const { page, offset } = listPage
    const ledger = await getTuitionCashflow(cashMonth)
    if (!ledger.ok) {
      const badMonth = ledger.code === 'INVALID_CASH_MONTH'
      return res.status(badMonth ? 400 : 422).render('tuition/cashflow', {
        ...viewData,
        error: badMonth ? responses.invalidCashflowMonth : responses.invalidCashflowTotals
      })
    }

    const showReview = view === 'review'
    const selectedRows = showReview ? ledger.reviewRows : ledger.rows
    const pagination = getPagination({ page, pageSize: CASHFLOW_PAGE_SIZE, totalCount: selectedRows.length })
    const viewUrl = (review, targetPage) => {
      const params = new URLSearchParams({ cashMonth })
      if (review) params.set('view', 'review')
      if (targetPage !== undefined) params.set('page', String(targetPage))
      return `${CASHFLOW_URL}?${params}`
    }
    const pageUrl = targetPage => viewUrl(showReview, targetPage)
    if (page > pagination.totalPages) return res.redirect(pageUrl(pagination.totalPages))

    return res.render('tuition/cashflow', {
      ...viewData,
      receivedText: formatAmount(ledger.totals.received),
      refundedText: formatAmount(ledger.totals.refunded),
      netText: formatAmount(ledger.totals.net),
      totalCount: ledger.rows.length,
      exportUrl: `${CSV_URL}?${new URLSearchParams({ cashMonth })}`,
      rows: selectedRows.slice(offset, offset + CASHFLOW_PAGE_SIZE).map(toDisplayRow),
      verifiedUrl: viewUrl(false),
      showReview,
      reviewUrl: viewUrl(true),
      reviewCount: ledger.reviewRows.length,
      ...getPaginationLinks(pagination, pageUrl)
    })
  },

  getCashflowCsv: async (req, res) => {
    const cashMonth = parseRequestedMonth(req)
    res.set('Cache-Control', 'no-store')
    const ledger = await getTuitionCashflow(cashMonth)
    if (!ledger.ok) {
      return ledger.code === 'INVALID_CASH_MONTH'
        ? res.status(400).type('text/plain').send(responses.getCashflowCsvInvalidMonth)
        : res.status(422).type('text/plain').send(responses.getCashflowCsvUnavailableAmountProfile)
    }
    return res.attachment(`cramschool-cashflow-${cashMonth}.csv`)
      .type('text/csv')
      .send(buildCashflowCsv(ledger.rows))
  }
}

module.exports = tuitionCashflowController
