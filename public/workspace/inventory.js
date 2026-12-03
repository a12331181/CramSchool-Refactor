// 管理員新增教材表單：保留原生表單驗證及送出機制。
(() => {
  const toggle = document.querySelector('[data-inventory-create-toggle]')
  const panel = document.getElementById('inventory-create-panel')
  if (!toggle || !panel) return
  const setOpen = open => {
    panel.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    if (open) panel.querySelector('input[name="name"]')?.focus()
    else toggle.focus()
  }
  toggle.addEventListener('click', () => setOpen(panel.hidden))
  panel.querySelector('[data-inventory-create-cancel]')?.addEventListener('click', () => setOpen(false))
})()
