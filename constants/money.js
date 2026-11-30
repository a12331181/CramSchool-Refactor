// 單價政策與現有帳務資料型態的技術界線分開。
const MAX_UNIT_PRICE = 100_000
// Payments.amount、TuitionPaymentGroups.amount、TuitionBillItems.amount 為 signed INT。
// 現階段整單付款仍需可儲存；第八階段部分付款再評估更大的帳單總額。
const MAX_TRANSACTION_AMOUNT = 2_147_483_647

module.exports = { MAX_UNIT_PRICE, MAX_TRANSACTION_AMOUNT }
