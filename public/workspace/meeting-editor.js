'use strict';
(() => {
  const content = document.getElementById('content')
  const files = document.getElementById('attachments')
  const picture = document.getElementById('record-picture')
  const replace = document.getElementById('replace')
  const existing = document.getElementById('existing-files')
  const newFiles = document.getElementById('new-files')
  const error = document.getElementById('file-error')
  const originals = [...existing.querySelectorAll('[data-file-name]')].map(node => ({name:node.dataset.fileName,image:node.dataset.image==='1'}))
  function refresh() {
    const replacing = !replace || replace.checked
    files.disabled = !replacing
    existing.hidden = replacing
    newFiles.replaceChildren()
    const selected = [...files.files]
    const invalid = selected.length > 3 || selected.some(f => f.size > 3*1024*1024 || !/\.(jpe?g|png|pdf|docx)$/i.test(f.name))
    error.textContent = invalid ? '最多 3 個檔案，每檔不得超過 3 MB，且須符合允許格式。' : ''
    files.setCustomValidity(invalid ? error.textContent : '')
    const current = replacing ? selected.map(f=>({name:f.name,image:/\.(jpe?g|png)$/i.test(f.name)})) : originals
    picture.replaceChildren(new Option('選擇圖片',''))
    current.forEach((f,i)=>{
      if (f.image) picture.add(new Option(f.name,String(i+1)))
      if (replacing) { const row=document.createElement('div');row.className='preview-file-row';row.textContent=f.name;newFiles.append(row) }
    })
    if (picture.options.length === 2) picture.selectedIndex=1
  }
  files.addEventListener('change', refresh)
  replace?.addEventListener('change', () => { files.value=''; refresh() })
  for (const button of document.querySelectorAll('[data-record-style]')) button.addEventListener('click', () => {
    const start=content.selectionStart,end=content.selectionEnd,selected=content.value.slice(start,end)
    let text
    if (button.dataset.recordStyle==='image') {
      if (!picture.value) { if (!files.disabled && picture.options.length===1) files.click(); else picture.focus(); return }
      text=`[[圖片${picture.value}]]`
    } else if (button.dataset.recordStyle==='bold') text=`**${selected||'文字'}**`
    else text=(start&&!content.value.slice(0,start).endsWith('\n')?'\n':'')+(selected||'項目').split('\n').map(line=>'- '+line).join('\n')
    content.setRangeText(text,start,end,'end');content.focus()
  })
  refresh()
})()
