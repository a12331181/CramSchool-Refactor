// Keep the actual File in its original input while recovering from a server-side
// validation error. No server staging, localStorage, sessionStorage or auto-retry.
// The native multipart flow remains available without JavaScript or without a file.
function bindStudentPhotoRetry(form, browser = window) {
  const file = form.querySelector('input[name=image]')
  const notice = form.querySelector('[data-student-retry-notice]')
  if (!file || !notice || typeof browser.fetch !== 'function') return
  let busy = false, blocked = false
  const fields = ['name','sex','birth','school','grade','tel','address','teachingNote','administrativeNote','reason']
  const element = (tag,text,cls) => {
    const node=document.createElement(tag)
    if (text) node.textContent=text
    if (cls) node.className=cls
    return node
  }
  function message(text) {
    const p=element('p',text,'stu-notice'); p.setAttribute('role','alert'); notice.replaceChildren(p)
  }
  function announce() {
    notice.tabIndex=-1;notice.focus({preventScroll:true});notice.scrollIntoView({block:'start'})
  }
  function safeStudentUrl(value,edit=false) {
    if(typeof value!=='string'||!value.startsWith('/admin/students/'))return null
    const url=new URL(value,browser.location.origin)
    if(url.origin!==browser.location.origin||!new RegExp(`^/admin/students/[1-9]\\d{0,9}${edit?'/edit':''}$`).test(url.pathname))return null
    return url.href
  }
  function block(text,latestUrl) {
    blocked=true;form.removeAttribute('aria-busy')
    for(const button of form.querySelectorAll('button[type=submit], input[type=submit]'))button.disabled=true
    message(text)
    const safe=safeStudentUrl(latestUrl,true)
    if(safe){const a=element('a','另開最新資料核對','ws-btn');a.href=safe;a.target='_blank';a.rel='noopener';notice.append(a)}
    announce()
  }
  function renderRetry(data) {
    form.querySelectorAll('[data-student-original-error]').forEach(node=>node.remove())
    const oldDuplicate=form.querySelector('[data-student-duplicate]')
    oldDuplicate?.remove()
    for(const key of fields){
      const input=form.elements.namedItem(key)
      if(!input)continue
      const id=`${key}-error`
      form.querySelector(`#${id}`)?.remove()
      const descriptions=(input.getAttribute('aria-describedby')||'').split(/\s+/).filter(x=>x&&x!==id)
      input.removeAttribute('aria-invalid')
      const error=key==='reason'&&data.reasonError?'更正離校學生資料須填寫原因。':data.fieldErrors?.[key]
      if(typeof error==='string'&&error){
        const text=element('span',error,'stu-field-error');text.id=id;input.after(text)
        input.setAttribute('aria-invalid','true');descriptions.push(id)
        const details=input.closest('details');if(details)details.open=true
      }
      if(descriptions.length)input.setAttribute('aria-describedby',descriptions.join(' '));else input.removeAttribute('aria-describedby')
    }
    if(data.staleProfile){block(data.formError||'資料已更新，請另開最新表單。',data.latestUrl);return}
    message((data.formError||'請核對可能重複建檔的學生。')+' 本次選取的照片仍留在目前表單，尚未儲存。')
    if(Array.isArray(data.duplicateCandidates)&&data.duplicateCandidates.length){
      if(typeof data.duplicateConfirmation!=='string'||!/^[0-9a-f]{64}$/.test(data.duplicateConfirmation)){block('確認資料不完整，請重新開啟頁面。');return}
      const section=element('section',null,'stu-notice');section.dataset.studentDuplicate='';section.setAttribute('aria-label','可能重複建檔')
      section.append(element('h2','可能重複建檔'),element('p','請先核對既有學生。若確認為不同學生，可繼續建立。'))
      const list=element('ul',null,'stu-duplicate-list')
      for(const c of data.duplicateCandidates){
        const li=element('li');const safe=Number.isSafeInteger(c.id)&&c.id>0?safeStudentUrl(`/admin/students/${c.id}`):null
        const label=`${c.name??''}（${c.studentNo??''}）`
        if(safe){const a=element('a',label);a.href=safe;a.target='_blank';a.rel='noopener';li.append(a)}else li.append(element('span',label))
        li.append(document.createTextNode(` · ${c.grade??''} · ${c.status===2?'離校':c.status===1?'在學':'待核對'} · ${c.match??''}`));list.append(li)
      }
      const label=element('label',null,'stu-check');const checkbox=element('input');checkbox.type='checkbox';checkbox.name='duplicateConfirmation';checkbox.value=data.duplicateConfirmation;checkbox.required=true
      label.append(checkbox,document.createTextNode(' 已確認為不同學生'));section.append(list,label);notice.after(section)
    }
    announce()
  }
  form.addEventListener('submit',async event=>{
    if(event.defaultPrevented)return
    if(busy||blocked){event.preventDefault();return}
    if(!file.files.length)return
    const action=new URL(form.getAttribute('action'),browser.location.href)
    if(action.origin!==browser.location.origin||!/^\/admin\/students(?:\/[1-9]\d{0,9})?$/.test(action.pathname)||form.method.toLowerCase()!=='post')return
    event.preventDefault();busy=true
    const payload=new FormData(form)
    const controls=[...form.elements].filter(c=>!c.disabled)
    controls.forEach(c=>{c.disabled=true});form.setAttribute('aria-busy','true');message('正在驗證並儲存學生資料…')
    try {
      const response=await browser.fetch(action.href,{method:'POST',body:payload,credentials:'same-origin',redirect:'error',headers:{'Accept':'application/json','X-Student-Photo-Retry':'1'}})
      const data=response.headers.get('content-type')?.includes('application/json')?await response.json():null
      if(response.ok&&data?.studentPhotoSaved===true){
        const destination=safeStudentUrl(data.redirect)
        if(!destination){block('儲存結果需要核對，請從學生名單確認，不要直接重送。');return}
        form.dataset.studentPhotoComplete='1';browser.location.assign(destination);return
      }
      controls.forEach(c=>{c.disabled=false});form.removeAttribute('aria-busy')
      if([400,409].includes(response.status)&&data?.studentPhotoRetry===true)renderRetry(data)
      else if([400,413].includes(response.status)){message('上傳或表單未通過檢查，請核對照片格式、大小及資料欄位。照片仍留在本表單。');announce()}
      else block('無法確認儲存結果或登入已失效。請另開學生名單核對，再重新開啟表單；不要直接重送。')
    } catch {
      controls.forEach(c=>{c.disabled=false});form.removeAttribute('aria-busy')
      block('連線中斷，無法確認儲存結果。請另開學生名單核對，再重新開啟表單；不要直接重送。')
    } finally {busy=false}
  },true)
}

for(const form of document.querySelectorAll('form[data-student-photo-retry]'))bindStudentPhotoRetry(form)
