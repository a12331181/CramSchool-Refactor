(() => {
  const form = document.getElementById('tuition-payment-group-form')
  const output = document.getElementById('payment-group-selected-total')
  form.addEventListener('change', () => {
    const total = [...form.querySelectorAll('input[name="billSelections"]:checked')]
      .reduce((sum, input) => sum + Number(input.dataset.amount), 0)
    output.textContent = total.toLocaleString('zh-TW')
  })
})()
