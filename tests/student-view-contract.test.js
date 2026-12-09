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

test('historical attendance shows roster link only when the server confirms current roster access',()=>{
 const source=read('views/students/attendance.handlebars')
 assert.match(source,/\{\{#if canReadRoster\}\}[^\n]*enrolledstudents[^\n]*\{\{\/if\}\}/)
 assert.match(source,/回本人課堂紀錄/)
 assert.match(read('views/students/detail.handlebars'),/\{\{#if noteError\}\}\{\{noteDraft\}\}\{\{else\}\}\{\{student.teachingNote\}\}\{\{\/if\}\}/)
})


test('historical student chooser links only eligible students to existing enrollment preview',()=>{
 const source=read('views/admin/courses/reenroll.handlebars')
 assert.match(source,/\{\{#if allowed\}\}[\s\S]*?enrolls\/add\?fromHistory=1[\s\S]*?\{\{\/if\}\}/)
 assert.match(source,/name="action" value="preview"/)
 assert.match(source,/\{\{#if allowed\}\}<label[^>]*><input type="checkbox" name="studentIds"/)
 assert.doesNotMatch(source,/name="action" value="confirm"/)
 const confirmation=read('views/admin/courses/reenroll-confirm.handlebars')
 assert.match(confirmation,/\{\{#if allowed\}\}<form[^>]*>[\s\S]*?name="confirmation"[\s\S]*?確認整批加入[\s\S]*?\{\{\/if\}\}/)
 assert.match(read('routes/adminCourseRoutes.js'),/router.post\('\/:courseId\/reenroll', authenticatedAdmin, adminCourseController.batchReenrollment\)/)
 assert.match(read('views/admin/students/enrollment-add.handlebars'),/name="fromHistory" value="1"/)
 assert.match(read('routes/adminCourseRoutes.js'),/router.get\('\/:courseId\/reenroll', authenticatedAdmin, adminCourseController.getReenrollmentPage\)/)
})
