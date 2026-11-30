// 以原生表單、按鈕及事件代理支援鍵盤操作，不使用 inline handler。
// 捕獲階段先確認；非同步表單 handler 必須尊重 defaultPrevented。
document.addEventListener('submit', event => {
  if (event.defaultPrevented) return
  const message = event.target.dataset?.confirm
  if (message && !window.confirm(message)) event.preventDefault()
}, true)
document.addEventListener('change', event => {
  if (event.defaultPrevented || !event.target.matches('[data-auto-submit]') || event.target.disabled) return
  event.target.form?.requestSubmit()
})
document.addEventListener('click', event => {
  if (event.defaultPrevented) return
  const button = event.target.closest?.('button[data-print]')
  if (!button || button.disabled) return
  event.preventDefault()
  window.print()
})

// 計費方式切換不得沿用另一種計費單位的價格；伺服器也驗證獨立欄位。
const billingType = document.querySelector('[data-original-billing-type]')
if (billingType) {
  const oldPrice = document.getElementById('price')
  const newPrice = document.getElementById('changed-type-price')
  const group = document.getElementById('changed-type-price-group')
  const synchronize = () => {
    const changed = billingType.value !== billingType.dataset.originalBillingType
    document.getElementById('original-price-group').hidden = changed
    oldPrice.disabled = changed
    oldPrice.required = !changed
    newPrice.value = ''
    newPrice.disabled = !changed
    newPrice.required = changed
    group.hidden = !changed
  }
  billingType.addEventListener('change', synchronize)
  synchronize()
}
