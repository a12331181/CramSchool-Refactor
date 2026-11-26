// 共用操作：不需要 inline event handler，保留原表單確認及列印行為。
document.addEventListener('submit', event => {
  const message = event.target.dataset?.confirm
  if (message && !window.confirm(message)) event.preventDefault()
})
document.addEventListener('change', event => {
  if (event.target.matches('[data-auto-submit]')) event.target.form?.requestSubmit()
})
document.addEventListener('click', event => {
  if (event.target.closest('[data-print]')) window.print()
})
