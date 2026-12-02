(() => {
  const form = document.getElementById('tuition-payment-group-form')
  const output = document.getElementById('payment-group-selected-total')
  form.addEventListener('input', () => {
    const total = [...form.querySelectorAll('input[data-allocation]')]
      .reduce((sum, input) => sum + Number(input.value || 0), 0)
    output.textContent = total.toLocaleString('zh-TW')
  })
})()
