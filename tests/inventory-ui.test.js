const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

function loadWith(file, stubs) {
  const filename = path.join(__dirname, '..', file)
  const module = { exports: {} }
  const localRequire = require('node:module').createRequire(filename)
  vm.runInNewContext(read(file), { module, exports: module.exports, require: id => Object.hasOwn(stubs, id) ? stubs[id] : localRequire(id) }, { filename })
  return module.exports
}

test('extra-fee query orders by persisted id; list row numbers do not replace record identities', async () => {
  const rows = [{ id: 4, name: '教材', price: 100 }, { id: 91, name: '報名費', price: 200 }]
  let options
  const service = loadWith('services/extraFeeService.js', { '../models': { ExtraFee: { findAll: async query => { options = query; return rows } } } })
  const controller = loadWith('controllers/adminExtraFeeController.js', { '../services/extraFeeService': service })
  let result
  await controller.getExtraFeeListPage({}, { render(view, data) { result = { view, data } } })
  assert.equal(JSON.stringify(options.order), JSON.stringify([['id', 'ASC']]))
  assert.equal(result.view, 'admin/extra-fees/index')
  assert.equal(JSON.stringify(result.data.extrafees.map(row => [row.id, row.rowNumber])), '[[4,1],[91,2]]')
  assert.ok(rows.every(row => row.rowNumber === undefined))
})

test('inventory serial numbers are computed after authorized course lookup', async () => {
  const actor = { id: 9 }
  const rows = [{ id: 2 }, { id: 16 }]
  const controller = loadWith('controllers/inventoryController.js', { '../services/inventoryService': { inventoryService: () => ({ courses: async user => { assert.equal(user, actor); return rows } }) } })
  await controller.list({ user: actor }, { render(view, data) {
    assert.equal(view, 'inventory/courses')
    assert.equal(JSON.stringify(data.courses.map(row => [row.id, row.rowNumber])), '[[2,1],[16,2]]')
  } })
})

test('course creation form opens, focuses and cancels without submitting', () => {
  const listeners = {}, attrs = {}, calls = []
  const toggle = { setAttribute: (key, value) => { attrs[key] = value }, addEventListener: (key, fn) => { listeners.toggle = fn }, focus: () => calls.push('toggle') }
  const panel = { hidden: true, querySelector(selector) { return selector === '[data-inventory-create-cancel]' ? { addEventListener: (key, fn) => { listeners.cancel = fn } } : { focus: () => calls.push('name') } } }
  vm.runInNewContext(read('public/workspace/inventory.js'), { document: { querySelector: () => toggle, getElementById: () => panel } })
  listeners.toggle(); assert.equal(panel.hidden, false); assert.equal(attrs['aria-expanded'], 'true')
  listeners.cancel(); assert.equal(panel.hidden, true); assert.equal(attrs['aria-expanded'], 'false')
  assert.deepEqual(calls, ['name', 'toggle'])
  assert.doesNotThrow(() => vm.runInNewContext(read('public/workspace/inventory.js'), { document: { querySelector: () => null, getElementById: () => null } }))
})
