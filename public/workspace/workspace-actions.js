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
  const selectedCount = () => choices.filter(choice => choice.checked).length
  const sync = () => {
    const n = selectedCount()
    count.textContent = `已選 ${n} 人`
    submit.disabled = n === 0 || n > 500
  }
  promotionForm.querySelector('[data-promotion-all]').addEventListener('click', () => { choices.forEach((c,i)=>{c.checked=i<500}); sync() })
  promotionForm.querySelector('[data-promotion-clear]').addEventListener('click', () => { choices.forEach(c=>{c.checked=false}); sync() })
  promotionForm.addEventListener('change',sync)
  promotionForm.addEventListener('submit',event=>{
    const n=selectedCount()
    if(n<1 || n>500 || !window.confirm(`確認升級 ${n} 位學生？同學年度不得重複升級。`)) event.preventDefault()
  })
  sync()
}

// Warn only after a student form changes; never persist personal data in browser storage.
for (const form of document.querySelectorAll('form[data-student-dirty]')) {
  let submitted = false
  const snapshot = () => JSON.stringify([...new FormData(form)].map(([key,value])=>[key,typeof value==='string'?value:[value.name,value.size,value.lastModified]]))
  const initial = snapshot()
  window.addEventListener('beforeunload', event=>{if(!submitted && snapshot()!==initial){event.preventDefault();event.returnValue=''}})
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
