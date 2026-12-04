const test = require('node:test')
const assert = require('node:assert/strict')
const { requestPage, requestReturn } = require('../utils/hrRequestReturn')

test('review return preserves bounded queue page only, rejects injected URL and invalid types', () => {
  assert.equal(requestReturn('leave','2'), '/admin/hr/requests?kind=leave&page=2')
  assert.equal(requestReturn('correction','100000'), '/admin/hr/requests?kind=correction&page=100000')
  for (const invalid of [undefined, null, [], ['2'], '0', '01', '100001', '2&next=//example.com','https://example.com', 2]) {
    assert.equal(requestPage(invalid), null)
    assert.equal(requestReturn('leave',invalid), null)
  }
  assert.equal(requestReturn('https://example.com','2'), null)
})
