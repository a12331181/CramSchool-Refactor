(() => {
  const notice = document.getElementById('payment-notice-text')
  const status = document.getElementById('copy-payment-notice-status')
  document.getElementById('copy-payment-notice').addEventListener('click', async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(notice.value)
        status.textContent = '已複製，可以貼到 LINE 或信件。'
        return
      }
    } catch {
      // 剪貼簿不可用時，選取文字供手動複製。
    }

    notice.focus()
    notice.select()
    status.textContent = '已選取文字，請手動複製。'
  })
})()
