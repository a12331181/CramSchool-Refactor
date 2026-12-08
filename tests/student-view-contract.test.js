// Dependency-free source checks supplement, but never replace, real template rendering.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const read = file => fs.readFileSync(path.join(__dirname,'..',file),'utf8')
const detail = read('views/admin/students/detail.handlebars')
function branch(name,next) {
  const start = detail.indexOf(`\n{{#if ${name}Tab}}`)
  const end = detail.indexOf(`\n{{#if ${next}Tab}}`,start+1)
  assert.ok(start>=0 && end>start)
  return detail.slice(start,end)
}
test('attendance tab consumes the attendance page rows, not makeup groups',()=>{
  const source = branch('attendance','makeup')
  assert.match(source,/\{\{#each rows\}\}/)
  for(const field of ['courseName','time','statusText','reason','calendarId']) assert.ok(source.includes(`{{${field}}}`),field)
  assert.doesNotMatch(source,/makeupGroups|name="makeupResolution"/)
})
test('makeup tab consumes its own paginated groups rather than the old flat table',()=>{
  const source=branch('makeup','billing')
  assert.match(source,/\{\{#each makeupGroups\}\}/)
  assert.match(source,/本頁 \{\{rows.length\}\} 筆/)
  assert.match(source,/\{\{#each rows\}\}/)
  assert.match(source,/\{\{original\}\}/)
  assert.doesNotMatch(source,/class="table-responsive"|name="attendMonth"/)
})
