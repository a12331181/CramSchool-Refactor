const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const page = require('../config/workspace-pages')
const menu = require('../config/workspace-menu')
const { navigationFor, navigationUrl, returnUrl } = require('../utils/workspaceNavigation')
const views = path.join(__dirname, '../views')
const read = name => fs.readFileSync(path.join(views, `${name}.handlebars`), 'utf8')
function walk(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir,e.name)) : [path.join(dir,e.name)]) }

test('all workspace view templates have explicit page metadata and valid admin navigation destinations', () => {
  const names=walk(views).map(f=>path.relative(views,f).replaceAll('\\','/')).filter(f=>f.endsWith('.handlebars')&&!/^(partials|layouts)\//.test(f)).map(f=>f.slice(0,-11))
  for (const name of names.filter(n=>!/^account\/(sign-in|sign-up|reset-password)$|^errors\/status$/.test(n))) {
    const context={user:{isAdmin:true},document:{title:'單據'},group:{id:1},isAdmin:true}
    const result=page(name,context)
    assert.notEqual(result.title,'校務工作台',name)
    assert.ok(result.tab,name)
    const m=menu(context.user,result.tab)
    assert.equal([m.home,m.about,...m.groups.flatMap(g=>g.items)].filter(x=>x.active).length,1,name)
  }
})

test('confirmation breadcrumbs stay in the originating course or makeup section', () => {
  const nav=navigationFor('/admin/courses/5/sessions/create?navParent='+encodeURIComponent('/admin/courses/5/calendar?page=2&month=2026-11'),true,'POST')
  const r=page('school/schedule/conflicts',{user:{isAdmin:true},workspaceNav:nav,activeNav:'admin-courses',workspaceTitle:'排課衝突提醒'})
  assert.equal(r.tab,'admin-courses')
  assert.equal(r.breadcrumbs.at(-2).href,'/admin/courses/5/calendar?page=2&month=2026-11')
  assert.equal(page('school/makeup-confirm',{user:{isAdmin:true}}).tab,'makeups')
  assert.equal(page('admin/salary/payday',{user:{isAdmin:true}}).title,'發薪日設定')
  const root='/admin/courses?page=3'
  const action=navigationUrl(navigationFor(root,true),'/admin/courses/5/close?_method=PUT')
  assert.equal(returnUrl(navigationFor(action,true,'PUT'),'/admin/courses'),root)
})

test('wide report and conflict tables are individually scrollable and accessible', () => {
  for (const name of ['admin/expenses/report','admin/salary/payday','admin/salary/preview','school/schedule/conflicts']) {
    const s=read(name), tables=s.match(/<table\b/g)||[], regions=s.match(/<div class="table-responsive ws-audit-scroll" tabindex="0" role="region" aria-label="[^"]+"><table\b/g)||[]
    assert.ok(tables.length>0,name); assert.equal(regions.length,tables.length,name)
  }
})

test('confirmation forms retain tokens and cancel without submitting', () => {
  for (const [name,token] of [['admin/courses/close-confirm','draftKey'],['school/makeup-confirm','conflictKey'],['school/makeup-student-confirm','studentConflictKey'],['school/schedule/conflicts','conflictKey']]) {
    const s=read(name); assert.ok(s.includes(`name="${token}"`),name); assert.ok(s.includes('name="_csrf"'),name)
    assert.match(s,/<div class="ws-form-actions">[\s\S]*?<button\b[\s\S]*?<a class="btn btn-secondary"[^]*?<\/a><\/div>/,name)
  }
  assert.match(read('admin/calendars/edit'),/<div class="ws-form-actions">[\s\S]*?儲存[\s\S]*?取消[\s\S]*?<\/form>/)
})
