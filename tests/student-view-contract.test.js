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


test('student avatars choose only local fixed assets and preserve restricted sex projection',()=>{
 const {studentAvatar}=require('../config/handlebars-helpers')
 for(const [sex,variant] of [['男','male'],['女','female'],[null,'neutral'],[undefined,'neutral'],['','neutral'],['<script>','neutral']]){
   assert.equal(studentAvatar(sex),`/assets/workspace/avatars/${variant}.png`)
   const asset=fs.readFileSync(path.join(__dirname,'..',`public/workspace/avatars/${variant}.png`))
   assert.equal(asset.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
   assert.equal(asset.readUInt32BE(16),320)
   assert.equal(asset.readUInt32BE(20),320)
   assert.equal(asset[25],6) // RGBA, transparent exterior
 }
 const {studentFields}=require('../policies/studentAccess')
 assert.ok(!studentFields('owner').includes('sex')&&!studentFields('session').includes('sex'))
 assert.match(read('views/partials/workspace/student-profile.handlebars'),/\{\{#if @root.restrictedProfile\}\}\s*\{\{> workspace\/student-avatar photo=student.image sex=null\}\}/)
 assert.match(detail,/workspace\/student-avatar photo=student.image sex=student.sex/)
 assert.match(read('views/admin/students/form.handlebars'),/workspace\/student-avatar photo=student.image sex=selectedSex preview=true/)
 const avatar=read('views/partials/workspace/student-avatar.handlebars')
 assert.match(avatar,/src="\{\{studentAvatar sex\}\}"/)
 assert.match(avatar,/data-student-avatar-image src="\{\{photo\}\}"/)
 assert.doesNotMatch(avatar,/\{\{\{|onerror=/)
})

test('course roster and student profile use the canonical grade helper even for empty historical values',()=>{
 const {studentGradeLabel}=require('../config/handlebars-helpers')
 const roster=read('views/courses/students.handlebars'),profile=read('views/partials/workspace/student-profile.handlebars')
 assert.match(roster,/<td data-label="年級">\{\{studentGradeLabel grade\}\}<\/td>/)
 assert.match(profile,/<th scope="row">年級<\/th><td>\{\{studentGradeLabel student.grade\}\}<\/td>/)
 for(const [value,label] of [['一年級','國小一年級'],['六年級','國小六年級'],['七年級','國中一年級'],['九年級','國中三年級'],['幼兒園大班','幼兒園大班'],['高中三年級','高中三年級'],['其他','其他'],['舊值','舊值（待核對）'],['','待核對'],[null,'待核對']])assert.equal(studentGradeLabel(value),label)
})

// A stale render assertion must not reject the legitimate historyPage URL.
test('formal history render fixture checks the actual pagination URL without overwriting directory page',()=>{
 const {cases}=require('../scripts/student-render-smoke')
 const {navPage}=require('../config/handlebars-helpers')
 const [, , fixture, required]=cases.find(([id])=>id==='16-history')
 assert.match(read('controllers/studentController.js'),/attend\?historyPage=\$\{n\}/)
 const target=navPage({},fixture.nextUrl)
 assert.equal(target,'/cramschool/students/8/courses/7/attend?historyPage=3')
 assert.ok(required.includes(target),'Render assertion must check the generated history URL')
 assert.ok(!required.includes('attend?page=3'),'Stale directory-page assertion')
})

test('render smoke compares escaped query URLs on real anchor attributes without decoding raw script checks',()=>{
 const {hasMarker}=require('../scripts/student-render-smoke')
 const url='/admin/students/8?page=1&status=active'
 assert.equal(hasMarker('<a href="/admin/students/8?page&#x3D;1&amp;status&#x3D;active">student</a>',url),true)
 assert.equal(hasMarker('<a href="/admin/students/8?page&#61;1&amp;status=active">student</a>',url),true)
 assert.equal(hasMarker('<a href="/admin/students/8?page=1&amp;status=left">student</a>',url),false)
 assert.equal(hasMarker('<p>'+url+'</p>',url),false)
 assert.equal(hasMarker('<a data-href="'+url+'">student</a>',url),false)
 assert.equal(hasMarker('<a href="/admin/students/8?page=1&amp;amp;status=active">student</a>',url),false)
 assert.equal(hasMarker('&lt;script&gt;studentRenderSentinel()&lt;/script&gt;','<script>studentRenderSentinel()</script>'),false)
})

test('course roster participates in student responsive scope including its context and heading',()=>{
 const roster=read('views/courses/students.handlebars')
 assert.match(roster,/^<div class="stu-scope">\s*\{\{> workspace\/page-heading\}\}/)
 assert.match(roster,/<p class="ws-context">\{\{referenceLabel course.courseNo course.name\}\}<\/p>/)
 assert.match(roster,/<\/div>\s*<\/div>\s*$/)
 const browser=read('scripts/student-browser-smoke.py')
 assert.doesNotMatch(browser,/name!='course-roster-grade'/)
})

test('teacher detail uses direct sections instead of misleading tabs and retains scoped actions',()=>{
 const detail=read('views/students/detail.handlebars'),courses=read('views/partials/workspace/student-courses.handlebars'),directory=read('views/students/index.handlebars')
 assert.doesNotMatch(detail,/stu-teacher-tabs|合法課程|本人歷史紀錄/)
 assert.match(detail,/id="teacher-note"/)
 assert.match(detail,/\/teaching-note"\}\}\#teacher-note/)
 assert.match(detail,/\{\{#unless retainedMakeup\}\}\{\{> workspace\/student-courses\}\}\{\{\/unless\}\}/)
 assert.match(detail,/指定補課點名/)
 assert.match(detail,/學生課表/);assert.doesNotMatch(detail,/學生名單/)
 assert.match(courses,/<h2>目前修課<\/h2>/)
 assert.match(courses,/\/calendar"\}\}">課程行事曆/)
 assert.match(courses,/\/attend"\}\}">出缺席紀錄/)
 assert.match(directory,/href="\/cramschool\/attend">本人授課及歷史紀錄/)
 const {cases}=require('../scripts/student-render-smoke')
 for(const id of ['16','16-owner','16-note-error','16-note-stale']){
  const [, , , required, forbidden]=cases.find(([name])=>name===id)
  assert.ok(required.includes('目前修課'))
  assert.ok(required.includes('/cramschool/students/8/courses/7/attend'))
  assert.ok(forbidden.includes('stu-teacher-tabs'))
 }
})

test('shared student note uses consistent wording without changing existing field or scoped editing',()=>{
 const form=read('views/admin/students/form.handlebars'), teacher=read('views/students/detail.handlebars')
 for(const source of [detail,form,teacher]){
  assert.match(source,/共用備註/)
  assert.match(source,/同一學生的各課程共用/)
  assert.doesNotMatch(source,/教學備註/)
 }
 assert.match(form,/id="teachingNote" name="teachingNote"/)
 assert.match(teacher,/\{\{#if ownerProfile\}\}\{\{#unless @root.user.isAdmin\}\}/)
 assert.match(teacher,/name="version" value="\{\{student.version\}\}"/)
 assert.match(teacher,/name="teachingNote"/)
 assert.match(teacher,/儲存共用備註/)
 assert.match(read('controllers/studentController.js'),/已儲存共用備註/)
 assert.match(read('controllers/adminStudentController.js'),/teachingNote:'共用備註最多2000字元。'/)
 assert.match(read('services/auditQueryService.js'),/teachingNote:'共用備註（遮罩）'/)
 const {cases}=require('../scripts/student-render-smoke')
 for(const id of ['02','03','04','16','16-owner','16-note-error','16-note-stale']){
  const [,,,required]=cases.find(([name])=>name===id)
  assert.ok(required.includes('共用備註'),id)
  assert.ok(required.includes('同一學生的各課程共用'),id)
 }
})


test('teacher detail keeps only student timetable in heading and retains filtered breadcrumb return',()=>{
 const teacher=read('views/students/detail.handlebars')
 const heading=teacher.split('{{/workspace/page-heading}}')[0]
 assert.equal((heading.match(/<a\b/g)||[]).length,1)
 assert.match(heading,/href="\/cramschool\/timetable\?studentId=\{\{student.id\}\}"/)
 assert.doesNotMatch(heading,/學生名單|#student-/)
 const {navigationFor}=require('../utils/workspaceNavigation')
 const page=require('../config/workspace-pages')('students/detail',{user:{isAdmin:false,isActive:true},workspaceNav:navigationFor('/cramschool/students/8?page=2',false,'GET')})
 assert.ok(page.breadcrumbs.some(item=>item.label==='學生名單'&&item.href==='/cramschool/students?page=2'))
 const {cases}=require('../scripts/student-render-smoke')
 for(const id of ['16','16-owner','16-note-error','16-note-stale']){
  const [,,,required,forbidden]=cases.find(([name])=>name===id)
  assert.ok(required.includes('/cramschool/timetable?studentId=8'),id)
  assert.ok(forbidden.includes('#student-8">學生名單</a>'),id)
 }
})
