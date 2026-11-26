(() => {
  const form = document.getElementById('tuition-item-payment')
  const inputs = [...form.querySelectorAll('input[name="paymentItems"]')]
  const output = document.getElementById('tuition-selected-total')
  const submit = form.querySelector('button[type="submit"]')
  const renderTotal = () => {
    const amount = inputs.reduce((sum, input) => input.checked ? sum + Number(input.dataset.amount) : sum, 0)
    output.textContent = amount.toLocaleString('zh-TW')
    submit.disabled = amount === 0 || amount > Number(form.dataset.maxAmount)
  }
  form.addEventListener('change', renderTotal)
  document.getElementById('tuition-select-unpaid').addEventListener('click', () => {
    inputs.forEach(input => { input.checked = true })
    renderTotal()
  })
  form.addEventListener('submit', event => {
    if (submit.disabled || !window.confirm('確認已收到 NT$ ' + output.textContent + '，要登記勾選的項目嗎？')) {
      event.preventDefault()
    }
  })
  renderTotal()
})()
