// School record controls; no inline handlers or HTML injection.
document.addEventListener('click', event => {
  const button = event.target.closest('[data-open-details], [data-close-details]')
  if (!button) return
  const details = document.getElementById(button.dataset.openDetails || button.dataset.closeDetails)
  if (details instanceof HTMLDetailsElement) details.open = Boolean(button.dataset.openDetails)
})
