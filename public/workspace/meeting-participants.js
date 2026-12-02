'use strict'
for (const root of document.querySelectorAll('[data-meeting-participants]')) {
  const input = root.querySelector('[data-participant-value]')
  const search = root.querySelector('#people-search')
  const chips = root.querySelector('[data-selected-people]')
  const options = [...root.querySelectorAll('[data-person-id]')]
  const selected = new Set(options.filter(o => o.dataset.selected).map(o => o.dataset.personId))
  function refresh() {
    input.value = [...selected].join(',')
    chips.replaceChildren()
    const q = search.value.trim().toLowerCase()
    let visible = 0
    for (const option of options) {
      const { personId, personLabel, inactive } = option.dataset
      option.hidden = selected.has(personId) || Boolean(inactive) || !`${personLabel} ${personId}`.toLowerCase().includes(q)
      if (!option.hidden) visible++
      if (!selected.has(personId)) continue
      const chip = document.createElement('span')
      chip.className = 'preview-chip'
      chip.append(document.createTextNode(personLabel + (inactive ? '（停用）' : '')))
      const remove = document.createElement('button')
      remove.type = 'button'; remove.textContent = '×'; remove.setAttribute('aria-label', `移除 ${personLabel}`)
      remove.addEventListener('click', () => { selected.delete(personId); refresh(); root.querySelector('summary').focus() })
      chip.append(remove); chips.append(chip)
    }
    root.querySelector('[data-no-people]').hidden = visible > 0
    root.querySelector('[data-people-count]').textContent = `已選擇 ${selected.size} 位參與者（最多 100 位）`
  }
  for (const option of options) option.addEventListener('click', () => {
    if (selected.size >= 100 || option.dataset.inactive) return
    selected.add(option.dataset.personId); refresh(); search.focus()
  })
  search.addEventListener('input', refresh)
  refresh()
}
