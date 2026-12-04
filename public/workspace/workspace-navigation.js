// Preferences contain UI state only; no personal, attendance or payroll data.
(() => {
  const frame = document.querySelector('.ws-frame')
  if (!frame) return
  const sidebar = frame.querySelector('.ws-sidebar')
  const collapse = sidebar?.querySelector('[data-nav-collapse]')
  const groups = [...frame.querySelectorAll('[data-nav-group]')]
  const key = 'cramschool.workspace.navigation.v3'
  let prefs = {}
  try { const value = JSON.parse(localStorage.getItem(key)); if (value && typeof value === 'object' && !Array.isArray(value)) prefs = value } catch {}
  if (!prefs.groups || typeof prefs.groups !== 'object' || Array.isArray(prefs.groups)) prefs.groups = {}
  const persist = () => { try { localStorage.setItem(key, JSON.stringify(prefs)) } catch {} }
  const setCompact = value => {
    frame.classList.toggle('ws-compact', value)
    collapse?.setAttribute('aria-expanded', String(!value))
    collapse?.setAttribute('aria-label', value ? '展開側邊欄' : '收合側邊欄')
    collapse?.setAttribute('title', value ? '展開側邊欄' : '收合側邊欄')
    prefs.compact = value
    persist()
  }
  setCompact(prefs.compact === true)
  collapse?.addEventListener('click', () => setCompact(!frame.classList.contains('ws-compact')))
  for (const group of groups) {
    const name = group.dataset.navGroup
    group.open = group.hasAttribute('data-nav-active') || prefs.groups[name] === true
    group.querySelector('summary')?.addEventListener('click', event => {
      if (sidebar.contains(group) && frame.classList.contains('ws-compact')) {
        event.preventDefault(); setCompact(false); group.open = true
      }
    })
    group.addEventListener('toggle', () => {
      prefs.groups[name] = group.open
      for (const other of groups) if (other !== group && other.dataset.navGroup === name && other.open !== group.open) other.open = group.open
      persist()
    })
  }
})()
