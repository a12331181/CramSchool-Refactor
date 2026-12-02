// School record controls; no inline handlers or HTML injection.
document.addEventListener('click', event => {
  const button = event.target.closest('[data-open-details], [data-close-details]')
  if (!button) return
  const details = document.getElementById(button.dataset.openDetails || button.dataset.closeDetails)
  if (details instanceof HTMLDetailsElement) details.open = Boolean(button.dataset.openDetails)
})

// Keep server-rendered links and native confirmation as fallbacks; enhance only these pages.
;(() => {
  const root = document.querySelector('.school-polish')
  if (!root || typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) return
  const dialog = document.createElement('dialog')
  dialog.className = 'preview-dialog'
  dialog.setAttribute('aria-labelledby','school-dialog-title')
  root.append(dialog)
  const el = (tag, text, cls) => {
    const node=document.createElement(tag)
    if(text!==undefined)node.textContent=text
    if(cls)node.className=cls
    return node
  }
  function button(label,handler,primary=false) {
    const node=el('button',label,`ws-btn ws-control${primary?' ws-primary':''}`)
    node.type='button';node.addEventListener('click',handler);return node
  }
  function open(title) {
    dialog.replaceChildren()
    const h=el('h2',title);h.id='school-dialog-title';dialog.append(h)
    if(!dialog.open)dialog.showModal()
  }
  for(const form of root.querySelectorAll('form[data-confirm-title][data-confirm]')) {
    delete form.dataset.confirm
    let approved=false
    form.addEventListener('submit',event=>{
      if(approved){approved=false;return}
      event.preventDefault()
      open('確認刪除')
      dialog.append(el('p',`確定要刪除「${form.dataset.confirmTitle}」嗎？`,'mt-3'),el('p','刪除後將不再顯示於列表。','preview-muted'))
      const actions=el('div',undefined,'ws-form-actions')
      const remove=button('刪除',()=>{approved=true;dialog.close();form.requestSubmit()});remove.classList.add('ws-control-danger')
      actions.append(button('取消',()=>dialog.close()),remove);dialog.append(actions)
    })
  }
  let generation=0
  dialog.addEventListener('close',()=>{generation++})
  for(const link of root.querySelectorAll('a[data-audit-history]'))link.addEventListener('click',async event=>{
    if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return
    event.preventDefault()
    const token=++generation
    open('異動歷史')
    const status=el('p','讀取紀錄中…','preview-muted');dialog.append(status)
    const actions=el('div',undefined,'ws-form-actions')
    const full=el('a','至操作紀錄查詢','ws-btn ws-control ws-primary');full.href=link.href
    actions.append(button('關閉',()=>dialog.close()),full);dialog.append(actions)
    try {
      const url=new URL(link.href);url.searchParams.set('format','history')
      const response=await fetch(url,{headers:{Accept:'application/json'},cache:'no-store'})
      if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))throw Error('History unavailable')
      const data=await response.json()
      if(token!==generation||!dialog.open)return
      status.textContent=`${data.rows[0]?.title||'指定資料'} · 共 ${data.count} 筆紀錄${data.count>data.rows.length?'（顯示最新 20 筆）':''}`
      const history=el('div',undefined,'preview-history')
      for(const row of data.rows) {
        const article=el('article');article.append(el('strong',row.action),el('p',`${row.time} · ${row.actor}`,'preview-muted'))
        const details=el('details');details.append(el('summary','檢視異動內容'))
        for(const change of row.changes) {
          const p=el('p',undefined,'mt-2');p.append(el('strong',change.label),el('br'),el('span',`異動前：${change.before}`,'preview-muted'),el('br'),el('span',`異動後：${change.after}`));details.append(p)
        }
        if(!row.changes.length)details.append(el('p','沒有可顯示的欄位差異。'))
        if(row.reason)details.append(el('p',`原因：${row.reason}`))
        article.append(details);history.append(article)
      }
      if(!data.rows.length)history.append(el('p','尚無歷史紀錄。'))
      dialog.insertBefore(history,actions)
    } catch {
      if(token===generation&&dialog.open)status.textContent='無法載入歷史紀錄，請使用下方操作紀錄入口重新查詢。'
    }
  })
})()
