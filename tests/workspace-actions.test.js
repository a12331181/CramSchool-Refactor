const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const source = fs.readFileSync(path.join(__dirname, '../public/workspace/workspace-actions.js'), 'utf8')

function harness({ confirm = true } = {}) {
  const handlers = new Map()
  const calls = { confirmations: [], prints: 0, submits: 0 }
  const document = {
    addEventListener: (name, handler, options) => handlers.set(name, { handler, options }),
    querySelector: () => null,
    querySelectorAll: () => []
  }
  const window = { confirm: message => { calls.confirmations.push(message); return confirm }, print: () => { calls.prints++ } }
  vm.runInNewContext(source, { document, window })
  function dispatch(name, target, defaultPrevented = false) {
    const event = { target, defaultPrevented, preventDefault() { this.defaultPrevented = true } }
    handlers.get(name).handler(event)
    return event
  }
  return { handlers, calls, dispatch }
}

test('explicit confirm precedes other submit handlers; cancel prevents submission', () => {
  const h = harness({ confirm: false })
  const e = h.dispatch('submit', { dataset: { confirm: '確認？' } })
  assert.equal(e.defaultPrevented, true)
  assert.equal(h.handlers.get('submit').options, true)
  assert.deepEqual(h.calls.confirmations, ['確認？'])
})

test('confirm acceptance and ordinary forms retain native submit; cancelled events are ignored', () => {
  const h = harness()
  assert.equal(h.dispatch('submit', { dataset: {} }).defaultPrevented, false)
  assert.equal(h.dispatch('submit', { dataset: { confirm: '確認？' } }).defaultPrevented, false)
  h.dispatch('submit', { dataset: { confirm: '不應執行' } }, true)
  assert.deepEqual(h.calls.confirmations, ['確認？'])
})

test('auto-submit calls requestSubmit only for enabled matching inputs', () => {
  const h = harness()
  const input = { matches: selector => selector === '[data-auto-submit]', form: { requestSubmit: () => h.calls.submits++ } }
  h.dispatch('change', input)
  h.dispatch('change', { ...input, disabled: true })
  h.dispatch('change', { ...input, matches: () => false })
  h.dispatch('change', input, true)
  h.dispatch('change', { ...input, form: null })
  assert.equal(h.calls.submits, 1)
})

test('print only dispatches for an enabled explicit print button, including icon child', () => {
  const h = harness()
  const target = { closest: selector => selector === 'button[data-print]' ? { disabled: false } : null }
  assert.equal(h.dispatch('click', target).defaultPrevented, true)
  h.dispatch('click', target, true)
  h.dispatch('click', { closest: () => ({ disabled: true }) })
  h.dispatch('click', { closest: () => null })
  assert.equal(h.calls.prints, 1)
})
