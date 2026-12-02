'use strict';
(() => {
  const content = document.getElementById('content')
  const files = document.getElementById('attachments')
  const picture = document.getElementById('record-picture')
  const imagePicker = document.getElementById('image-picker')
  const attachmentPicker = document.getElementById('attachment-picker')
  const existing = document.getElementById('existing-files')
  const newFiles = document.getElementById('new-files')
  const error = document.getElementById('file-error')
  const removed = document.getElementById('removed-attachment-ids')
  const count = document.getElementById('attachment-count')
  const insert = document.querySelector('[data-record-style="image"]')
  const originals = [...existing.querySelectorAll('[data-file-id]')].map(node => ({id:node.dataset.fileId,name:node.dataset.fileName,image:node.dataset.image==='1'}))
  let current = [...originals]
  const isImage = file => /\.(jpe?g|png)$/i.test(file.name)
  function renderRow(item, container) {
    const row = document.createElement('div')
    row.className = 'preview-file-row'
    const name = document.createElement('div')
    name.textContent = item.name
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'preview-file-remove'
    button.textContent = '×'
    button.setAttribute('aria-label', `移除 ${item.name}`)
    button.addEventListener('click', () => remove(item))
    row.append(name, button)
    container.append(row)
  }
  function refresh(preferred) {
    const transfer = new DataTransfer()
    current.filter(item => item.file).forEach(item => transfer.items.add(item.file))
    files.files = transfer.files
    if (removed) removed.value = originals.filter(item => !current.includes(item)).map(item => item.id).join(',')
    existing.replaceChildren()
    newFiles.replaceChildren()
    picture.replaceChildren(new Option('請選擇要插入的圖片',''))
    current.forEach((item, index) => {
      renderRow(item, item.file ? newFiles : existing)
      if (item.image) picture.add(new Option(item.name, String(index + 1)))
    })
    if (preferred?.image && current.includes(preferred)) picture.value = String(current.indexOf(preferred) + 1)
    else if (picture.options.length === 2) picture.selectedIndex = 1
    insert.disabled = !picture.value
    picture.disabled = picture.options.length === 1
    count.textContent = `${current.length} / 3 個檔案`
  }
  function add(picker, imagesOnly) {
    const selected = [...picker.files]
    picker.value = ''
    if (!selected.length) return
    if (current.length + selected.length > 3 || selected.some(file => file.size > 3 * 1024 * 1024 || !/\.(jpe?g|png|pdf|docx)$/i.test(file.name) || (imagesOnly && !isImage(file)))) {
      error.textContent = imagesOnly ? '內文圖片僅支援 JPG、PNG；總共最多 3 個檔案，每檔最多 3 MB。' : '最多 3 個檔案，每檔不得超過 3 MB，且須符合允許格式。'
      return
    }
    const previous = current[Number(picture.value) - 1]
    const added = selected.map(file => ({file,name:file.name,image:isImage(file)}))
    current.push(...added)
    error.textContent = ''
    refresh(imagesOnly ? added[0] : previous)
  }
  function remove(item) {
    const previous = [...current]
    const index = previous.indexOf(item) + 1
    if (item.image && content.value.includes(`[[圖片${index}]]`) && !window.confirm('移除此圖片也會移除內文中的對應圖片引用，確定移除？')) return
    const preferred = previous[Number(picture.value) - 1]
    current = current.filter(candidate => candidate !== item)
    // References are positions in the complete attachment list, not just images.
    // Map once from the old positions so a PDF removal cannot shift to the wrong picture.
    content.value = content.value.replace(/\[\[圖片([1-3])\]\]/g, (marker, number) => {
      const original = previous[Number(number) - 1]
      if (!original?.image) return marker
      const next = current.indexOf(original)
      return next < 0 ? '' : `[[圖片${next + 1}]]`
    })
    error.textContent = ''
    refresh(preferred)
  }
  document.getElementById('choose-image').addEventListener('click', () => imagePicker.click())
  document.getElementById('choose-attachment').addEventListener('click', () => attachmentPicker.click())
  imagePicker.addEventListener('change', () => add(imagePicker, true))
  attachmentPicker.addEventListener('change', () => add(attachmentPicker, false))
  picture.addEventListener('change', () => { insert.disabled = !picture.value })
  for (const button of document.querySelectorAll('[data-record-style]')) button.addEventListener('click', () => {
    const start=content.selectionStart,end=content.selectionEnd,selected=content.value.slice(start,end)
    let text
    if (button.dataset.recordStyle==='image') {
      if (!picture.value) return
      text=`[[圖片${picture.value}]]`
    } else if (button.dataset.recordStyle==='bold') text=`**${selected||'文字'}**`
    else text=(start&&!content.value.slice(0,start).endsWith('\n')?'\n':'')+(selected||'項目').split('\n').map(line=>'- '+line).join('\n')
    content.setRangeText(text,start,end,'end');content.focus()
  })
  refresh()
})()
