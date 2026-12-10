// 以原生表單、按鈕及事件代理支援鍵盤操作，不使用 inline handler。
// 捕獲階段先確認；非同步表單 handler 必須尊重 defaultPrevented。
document.addEventListener('submit', event => {
  if (event.defaultPrevented) return
  const message = event.target.dataset?.confirm
  if (message && !window.confirm(message)) event.preventDefault()
}, true)
document.addEventListener('change', event => {
  if (event.defaultPrevented || !event.target.matches('[data-auto-submit]') || event.target.disabled) return
  event.target.form?.requestSubmit()
})
document.addEventListener('click', event => {
  if (event.defaultPrevented) return
  const button = event.target.closest?.('button[data-print]')
  if (!button || button.disabled) return
  event.preventDefault()
  window.print()
})

// 計費方式切換不得沿用另一種計費單位的價格；伺服器也驗證獨立欄位。
const billingType = document.querySelector('[data-original-billing-type]')
if (billingType) {
  const oldPrice = document.getElementById('price')
  const newPrice = document.getElementById('changed-type-price')
  const group = document.getElementById('changed-type-price-group')
  const synchronize = () => {
    const changed = billingType.value !== billingType.dataset.originalBillingType
    document.getElementById('original-price-group').hidden = changed
    oldPrice.disabled = changed
    oldPrice.required = !changed
    newPrice.value = ''
    newPrice.disabled = !changed
    newPrice.required = changed
    group.hidden = !changed
  }
  billingType.addEventListener('change', synchronize)
  synchronize()
}

// Grade promotion is explicit, never scheduled. Counts are a UI aid; server revalidates the batch.
const promotionForm = document.querySelector('form[data-grade-promotion]')
if (promotionForm) {
  const choices = [...promotionForm.querySelectorAll('input[name="selected"]')]
  const count = promotionForm.querySelector('[data-promotion-count]')
  const submit = promotionForm.querySelector('[data-promotion-submit]')
  const limit = Number(promotionForm.dataset.promotionLimit) || 500
  const selectedCount = () => choices.filter(choice => choice.checked).length
  const sync = () => {
    const n = selectedCount()
    count.textContent = `已選 ${n} / ${limit} 人`
    submit.disabled = n === 0 || n > limit
  }
  promotionForm.querySelector('[data-promotion-all]').addEventListener('click', () => { choices.forEach((c,i)=>{c.checked=i<limit}); sync() })
  promotionForm.querySelector('[data-promotion-clear]').addEventListener('click', () => { choices.forEach(c=>{c.checked=false}); sync() })
  promotionForm.addEventListener('change',sync)
  promotionForm.addEventListener('submit',event=>{
    const n=selectedCount()
    if(n<1 || n>limit || !window.confirm(`確認升級 ${n} 位學生？同學年度不得重複升級。`)) event.preventDefault()
  })
  sync()
}

// Warn only after a student form changes; never persist personal data in browser storage.
for (const form of document.querySelectorAll('form[data-student-dirty]')) {
  let submitted = false
  const snapshot = () => JSON.stringify([...new FormData(form)].map(([key,value])=>[key,typeof value==='string'?value:(value.name?[value.name,value.size,value.lastModified]:null)]))
  const initial = snapshot()
  window.addEventListener('beforeunload', event=>{if(!submitted && form.dataset.studentPhotoComplete!=='1' && snapshot()!==initial){event.preventDefault();event.returnValue=''}})
  form.addEventListener('submit',event=>{if(!event.defaultPrevented)submitted=true})
}

// maxlength counts UTF-16 units; validate the same Unicode code-point limit as the service.
function validateStudentNote(field) {
  const max=Number(field.dataset.studentNoteLimit)
  const length=Array.from(field.value.replace(/\r\n?/g,'\n')).length
  field.setCustomValidity(length>max?`備註最多 ${max} 字元。`:'')
}
document.addEventListener('input',event=>{
  if(event.target.matches?.('textarea[data-student-note-limit]'))validateStudentNote(event.target)
})
for(const field of document.querySelectorAll('textarea[data-student-note-limit]'))validateStudentNote(field)

// A missing or unreadable stored photo must not leave a broken image in the detail view.
for (const img of document.querySelectorAll('[data-student-avatar-image]')) {
  const fallback=()=>{img.hidden=true}
  img.addEventListener('error',fallback)
  if(img.complete&&!img.naturalWidth)fallback()
}

// Temporary local preview only. Server validation remains authoritative.
for (const panel of document.querySelectorAll('[data-student-photo]')) {
  const field=panel.querySelector('input[type=file]'), remove=panel.querySelector('input[name=removeImage]')
  const img=panel.querySelector('[data-student-photo-image]'), placeholder=panel.querySelector('[data-student-photo-placeholder]'), message=panel.querySelector('[data-student-photo-message]')
  const original=img.getAttribute('src'); let generation=0
  const sex=panel.closest('form').querySelector('select[name=sex]')
  const syncAvatar=()=>{placeholder.src=`/assets/workspace/avatars/${sex?.value==='女'?'female':sex?.value==='男'?'male':'neutral'}.png`}
  sex?.addEventListener('change',syncAvatar);syncAvatar()
  img.addEventListener('error',()=>{img.hidden=true;placeholder.hidden=false})
  const show=(src)=>{if(src){img.src=src;img.hidden=false;placeholder.hidden=true;if(img.complete&&!img.naturalWidth){img.hidden=true;placeholder.hidden=false}}else{img.removeAttribute('src');img.hidden=true;placeholder.hidden=false}}
  const sync=()=>{
    const current=++generation, file=field.files[0]
    field.setCustomValidity('');message.textContent=''
    if(remove?.checked&&file){field.setCustomValidity('不可同時替換與移除照片。');message.textContent='請取消移除或清除所選檔案。';show(original);return}
    if(!file){show(remove?.checked?null:original);return}
    if(file.size>10*1024*1024||!['image/jpeg','image/png','image/gif','image/webp'].includes(file.type)){field.setCustomValidity('請選擇 10 MB 以內的支援圖片。');message.textContent=field.validationMessage;show(original);return}
    const reader=new FileReader();reader.onload=()=>{if(generation===current)show(reader.result)};reader.onerror=()=>{if(generation===current){show(original);message.textContent='無法預覽，請重新選擇照片。';field.setCustomValidity(message.textContent)}};reader.readAsDataURL(file)
  }
  field.addEventListener('change',sync);remove?.addEventListener('change',sync);sync()
}
