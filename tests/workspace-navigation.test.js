const test = require('node:test')
const assert = require('node:assert/strict')
const { navigationFor, navigationUrl, paginationUrl, returnUrl, breadcrumbs, workspaceNavigation } = require('../utils/workspaceNavigation')
const page = require('../config/workspace-pages')
const helpers = require('../config/handlebars-helpers')
const query = url => new URL(url, 'https://example.invalid').searchParams

test('admin student search and page survive edit, multipart action and return', () => {
  const list = '/admin/students?page=3&courseId=4&q=%E7%8E%8B+%E5%B0%8F'
  const source = navigationFor(list, true)
  const edit = navigationUrl(source, '/admin/students/8/edit')
  assert.equal(query(edit).get('navFrom'), list)
  const action = navigationUrl(navigationFor(edit, true), '/admin/students/8?_method=PUT')
  assert.equal(query(action).get('_method'), 'PUT')
  assert.equal(returnUrl(navigationFor(action, true, 'PUT'), '/admin/students'), list)
})

test('legacy student detail page keeps the existing directory query', () => {
  const nav = navigationFor('/cramschool/students/9?page=2&courseId=7&q=Lee', false)
  assert.equal(returnUrl(nav, '/cramschool/students'), '/cramschool/students?page=2&courseId=7&q=Lee')
})

test('create form on root list keeps previous filters; pagination does not retain stale page', () => {
  const nav = navigationFor('/admin/teachers?page=2&status=1', true)
  assert.equal(paginationUrl(nav, '/admin/teachers?page=3&status=1'), '/admin/teachers?page=3&status=1')
  const create = navigationUrl(navigationFor('/admin/students?page=2', true), '/admin/students/create')
  const action = navigationUrl(navigationFor(create, true), '/admin/students')
  assert.equal(returnUrl(navigationFor(action, true, 'POST'), '/admin/students'), '/admin/students?page=2')
})

test('nested attendance list retains month, status and both levels through forms and pagination', () => {
  const root = '/cramschool/attend?page=4'
  const list = navigationUrl(navigationFor(root, false), '/cramschool/attend/courses/5/sessions?page=2&month=2026-11&status=completed')
  const nav = navigationFor(list, false)
  const next = paginationUrl(nav, '/cramschool/attend/courses/5/sessions?page=3&month=2026-11&status=completed')
  assert.equal(query(next).get('navFrom'), root)
  const detail = navigationUrl(nav, '/cramschool/attend/courses/5/calendar/7/students')
  const action = navigationUrl(navigationFor(detail, false), '/cramschool/attend/courses/5/calendar/7/students/8?_method=PUT')
  const back = navigationFor(action, false, 'PUT')
  assert.equal(returnUrl(back, '/cramschool/attend'), root)
  const nested = returnUrl(back, '/cramschool/attend/courses/5/sessions')
  assert.equal(query(nested).get('month'), '2026-11')
  assert.equal(query(nested).get('status'), 'completed')
  assert.equal(query(nested).get('page'), '2')
  assert.equal(query(nested).get('navFrom'), root)
})

test('external and malformed origins, duplicate parameters, invalid values and unrelated list are rejected', () => {
  for (const source of ['https://evil.invalid', '//evil.invalid', '/\\evil.invalid', '/admin/students/../users', '/admin%2fstudents', '/admin/students#x', '/admin/users?page=2', '/admin/students/delete']) {
    const nav = navigationFor('/admin/students/1/edit?navFrom=' + encodeURIComponent(source), true)
    assert.equal(returnUrl(nav, '/admin/students'), '/admin/students', source)
  }
  const bad = '/admin/students?page=1&page=2&courseId=-3&q=ok&token=SECRET'
  const nav = navigationFor('/admin/students/1/edit?navFrom=' + encodeURIComponent(bad), true)
  assert.equal(returnUrl(nav, '/admin/students'), '/admin/students?q=ok')
  const dup = navigationFor('/admin/students/1/edit?navFrom=%2Fadmin%2Fstudents%3Fpage%3D2&navFrom=%2Fadmin%2Fstudents%3Fpage%3D3', true)
  assert.equal(returnUrl(dup, '/admin/students'), '/admin/students')
})

test('parent list is restricted to same entity and admin role', () => {
  const wrong = '/admin/courses/6/calendar?page=2'
  const path = '/admin/courses/5/sessions/create?navParent=' + encodeURIComponent(wrong)
  assert.equal(navigationFor(path, true).parent, null)
  assert.equal(navigationFor(path, false).parent, null)
  const nav = navigationFor('/cramschool/students/1?navFrom=%2Fadmin%2Fstudents%3Fpage%3D2', false)
  assert.equal(returnUrl(nav, '/cramschool/students'), '/cramschool/students')
})

test('breadcrumbs honor active section, nested parents, roles and Windows view names', () => {
  const nav = navigationFor('/admin/courses/5/sessions/create', true)
  const result = page('admin\\calendars\\create', { user: { isAdmin: true }, workspaceNav: nav })
  assert.deepEqual(result.breadcrumbs.map(x => x.label), ['校務總覽', '課程管理', '課程行事曆', '新增課堂'])
  assert.equal(result.breadcrumbs[2].href, '/admin/courses/5/calendar')
  assert.equal(result.breadcrumbs.at(-1).current, true)
  assert.ok(breadcrumbs({ tab: 'admin-students', title: '學生基本資料' }, {}, false).every(x => !x.href?.startsWith('/admin/')))
  assert.deepEqual(page('school/home', {}).breadcrumbs, [{ label: '校務總覽', current: true }])
})

test('helper builds known paths and middleware preserves independent tab state', () => {
  const res = { locals: {} }
  let called = false
  workspaceNavigation({ originalUrl: '/admin/students?page=2', method: 'GET', user: { isAdmin: true } }, res, () => { called = true })
  assert.ok(called)
  const target = helpers.navHref(res.locals, '/admin/students/', 5, '/edit', {})
  assert.equal(query(target).get('navFrom'), '/admin/students?page=2')
  assert.equal(query(helpers.navHref({ workspaceNav: navigationFor('/admin/students?page=7', true) }, '/admin/students/', 5, '/edit', {})).get('navFrom'), '/admin/students?page=7')
})


test('billing breadcrumbs retain the existing validated month and filters', () => {
  const ctx = { user: { isAdmin: true }, billingMonth: '2026-10', backUrl: '/cramschool/payment?billingMonth=2026-10&page=3&filter=unpaid&totals=1' }
  const result = page('tuition/course-monthly-list', ctx)
  assert.equal(result.breadcrumbs[1].href, ctx.backUrl)
  const bill = page('tuition/bill-detail', { user: { isAdmin: true }, bill: { billingMonth: '2026-10' } })
  assert.equal(bill.breadcrumbs[1].href, '/cramschool/tuition/students?billingMonth=2026-10')
  assert.ok(page('tuition/course-monthly-list', { ...ctx, user: { isAdmin: false } }).breadcrumbs.every(x => !x.href?.includes('/payment')))
})

test('diary directory filters and both list pages survive nested navigation', () => {
  const root='/cramschool/diaries?page=2&q=%E7%8E%8B&status=closed'
  const list=navigationUrl(navigationFor(root,false),'/cramschool/courses/5/diaries?page=3')
  const edit=navigationUrl(navigationFor(list,false),'/cramschool/courses/5/diaries/7/edit')
  assert.equal(query(edit).get('navFrom'),root)
  assert.equal(query(edit).get('navParent'),'/cramschool/courses/5/diaries?page=3')
  const back=navigationFor(edit,false)
  assert.equal(returnUrl(back,'/cramschool/diaries'),root)
  assert.equal(query(returnUrl(back,'/cramschool/courses/5/diaries')).get('page'),'3')
  assert.equal(paginationUrl(navigationFor(root,false),'/cramschool/diaries?page=3&q=%E7%8E%8B&status=closed'),'/cramschool/diaries?page=3&q=%E7%8E%8B&status=closed')
})

test('diary breadcrumb follows the actual entry and retains both pages through edit, pagination and return',()=>{
 const courseRoot='/cramschool/courses?page=4'
 const listPath='/cramschool/courses/5/diaries'
 const list=navigationUrl(navigationFor(courseRoot,false),listPath+'?page=2')
 assert.equal(query(list).get('navFrom'),courseRoot)
 const context=url=>({user:{isAdmin:false},workspaceNav:navigationFor(url,false)})
 const listCrumbs=page('school/diaries/course-list',context(list)).breadcrumbs
 assert.deepEqual(listCrumbs.map(x=>x.label),['校務總覽','課程列表','教師日誌列表'])
 assert.equal(listCrumbs[1].href,courseRoot)
 const next=paginationUrl(navigationFor(list,false),listPath+'?page=3')
 assert.equal(query(next).get('navFrom'),courseRoot)
 const edit=navigationUrl(navigationFor(list,false),listPath+'/7/edit')
 const crumbs=page('school/diaries/edit',context(edit)).breadcrumbs
 assert.deepEqual(crumbs.map(x=>x.label),['校務總覽','課程列表','教師日誌列表','修改教師日誌'])
 assert.equal(crumbs[1].href,courseRoot)
 assert.equal(query(crumbs[2].href).get('page'),'2')
 assert.equal(query(crumbs[2].href).get('navFrom'),courseRoot)
 const form=navigationUrl(navigationFor(edit,false),listPath+'/7/edit')
 assert.equal(returnUrl(navigationFor(form,false,'POST'),listPath),crumbs[2].href)
 const overview='/cramschool/diaries?page=2&q=Lee&status=active'
 const fromOverview=navigationUrl(navigationFor(overview,false),listPath)
 assert.deepEqual(page('school/diaries/course-list',context(fromOverview)).breadcrumbs.map(x=>x.label),['校務總覽','教師日誌總覽入口','教師日誌列表'])
 assert.equal(page('school/diaries/course-list',context(fromOverview)).breadcrumbs[1].href,overview)
 assert.equal(page('school/diaries/detail',context(listPath+'/7')).breadcrumbs[1].href,'/cramschool/diaries')
 assert.equal(query(navigationUrl(navigationFor(courseRoot,false),'/cramschool/meetings/7')).get('navFrom'),null)
})

test('inventory breadcrumbs preserve hierarchy for direct and list-origin detail URLs', () => {
  const base='/cramschool/inventory'
  for(const admin of [true,false]) {
    const user={isAdmin:admin}
    for(const [view,suffix,labels] of [
      ['courses','',['校務總覽','教材庫存']],
      ['course','/16',['校務總覽','教材庫存','班級教材庫存']],
      ['item','/16/2?page=2',['校務總覽','教材庫存','班級教材庫存','教材異動紀錄']],
      ['transfer','/16/2/transfer',['校務總覽','教材庫存','班級教材庫存','教材異動紀錄','跨班教材移轉']]
    ]) {
      const url=base+suffix
      const result=page('inventory/'+view,{user,workspaceNav:navigationFor(url,admin)})
      assert.deepEqual(result.breadcrumbs.map(b=>b.label),labels)
      if(labels.length>3) assert.equal(result.breadcrumbs[2].href,base+'/16')
      if(labels.length>4) assert.equal(result.breadcrumbs[3].href,base+'/16/2')
    }
  }
})

test('profile cancellation returns to the viewed profile and preserves teacher directory context', () => {
  const root = '/cramschool/teachers?page=3'
  const edit = '/users/28/edit?navFrom=' + encodeURIComponent(root)
  const target = helpers.navHref({ workspaceNav: navigationFor(edit, false) }, '/users/', 28, {})
  assert.equal(new URL(target, 'https://example.invalid').pathname, '/users/28')
  assert.equal(query(target).get('navFrom'), root)
  const fs = require('node:fs')
  const template = fs.readFileSync(require('node:path').join(__dirname, '../views/account/edit-profile.handlebars'), 'utf8')
  assert.match(template, /<div class="ws-form-actions">\s*\{\{> workspace\/action-button label="更新個人資料" primary=true submit=true\}\}\s*\{\{> workspace\/action-link href=\(navHref @root "\/users\/" profile.id\) label="取消"\}\}\s*<\/div>\s*<\/form>/)
  assert.doesNotMatch(template, /回個人資料/)
})

test('diary directory and per-course listing share the approved names including pagination', () => {
  const ctx = url => ({ user: { isAdmin: false }, workspaceNav: navigationFor(url, false) })
  assert.equal(page('school/diaries/index', ctx('/cramschool/diaries')).title, '教師日誌總覽入口')
  assert.equal(page('school/diaries/course-list', ctx('/cramschool/courses/1/diaries')).title, '教師日誌列表')
  const fs = require('node:fs'), path = require('node:path')
  for (const [view, label] of [['index', '教師日誌總覽入口'], ['course-list', '教師日誌列表']]) {
    assert.ok(fs.readFileSync(path.join(__dirname, '../views/school/diaries', view+'.handlebars'), 'utf8').includes(`ariaLabel="${label}分頁"`))
  }
})
