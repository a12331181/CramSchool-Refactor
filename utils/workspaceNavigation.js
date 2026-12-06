// 只保存已知列表的查詢條件。導覽不是授權，目的 Route 仍須自行驗證。
const id = value => /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647
const month = value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
const studentTuitionStatus = require('../constants/studentTuitionStatus')
// 導覽角色表示需與帳號授權接受的布林／數字格式一致；不取代 Route 授權。
const hasAdminRole = user => user?.isAdmin === true || user?.isAdmin === 1
const fields = { page: id, courseId: value => id(value) || value === 'none', q: value => value.length <= 80,
  payKind: value => ['monthly','work_hour','lesson','teaching_hour','revenue_share','lecturer','monthly_coverage'].includes(value),
  workMode: value => ['fixed','flexible','teaching_only'].includes(value),
  month, history: value => ['0','1'].includes(value), billingMonth: month, filter: value => ['all', 'unpaid', 'review'].includes(value), totals: value => value === '1',
  status: value => ['all','active','left','closed','1', '2', '3', 'scheduled', 'completed', 'cancelled', ...Object.keys(studentTuitionStatus)].includes(value) }
const lists = [
  ['/cramschool/inventory','inventory','教材庫存',[]],
  ['/admin/course-prefixes', 'admin-course-prefixes', '課程編號設定', []],
  ['/admin/classrooms', 'admin-classrooms', '教室管理', []],
  ['/admin/students', 'admin-students', '學生管理', ['page', 'courseId', 'q','status']],
  ['/admin/courses', 'admin-courses', '課程管理', ['page']],
  ['/admin/teachers/work-attendance', 'admin-attendance-review', '全校出勤核對', ['month']],
  ['/admin/teachers', 'admin-teachers', '員工管理', ['page', 'status', 'q', 'payKind', 'workMode']],
  ['/admin/extrafees', 'extra-fees', '額外費用設定', []],
  ['/admin/users', 'accounts', '帳號管理', ['page']],
  ['/cramschool/payment', 'fees', '課程收費', ['billingMonth', 'page', 'filter', 'totals']],
  ['/cramschool/tuition/students', 'billing', '學生帳務', ['billingMonth', 'page', 'status']],
  ['/cramschool/students', 'students', '學生名單', ['page', 'courseId', 'q']],
  ['/cramschool/courses', 'courses', '課程列表', ['page']],
  ['/cramschool/teachers/work-clock', 'work-clock', '我的打卡', []],
  ['/cramschool/teachers/work-leaves', 'work-leaves', '我的請假', []],
  ['/cramschool/teachers/work-attendance', 'work-attendance', '我的月出勤', ['month']],
  ['/cramschool/teachers/work-shifts', 'work-shifts', '我的工作班表', ['month']],
  ['/cramschool/teachers', 'teachers', '教師名單', ['page']],
  ['/cramschool/attend', 'attendance', '課程點名', ['page']],
  ['/admin/announcements', 'admin-announcements', '公告管理', ['page']],
  ['/cramschool/meetings', 'meetings', '會議紀錄', ['page']],
  ['/cramschool/diaries', 'diaries', '教師日誌總覽入口', ['page','q','status']],
  [/^\/admin\/courses\/([1-9]\d*)\/calendar$/, 'admin-courses', '課程行事曆', ['page', 'month', 'history']],
  [/^\/cramschool\/attend\/courses\/([1-9]\d*)\/sessions$/, 'attendance', '課堂點名', ['page', 'month', 'status']],
  [/^\/cramschool\/courses\/([1-9]\d*)\/diaries$/, 'diaries', '教師日誌列表', ['page']]
]
const navRoots = {
  expenses: { path: '/admin/expenses', label: '營運支出', admin: true },
  'operating-report': { path: '/admin/expenses/report', label: '營運收支月報', admin: true },
  employee: { path: '/employee', label: '我的出勤與薪資' },
  hr: { path: '/admin/hr', label: '人事管理', admin: true },
  'own-payroll': { path: '/cramschool/teachers/payroll', label: '薪資單' },
  'admin-payroll': { path: '/admin/salary/statements', label: '薪資管理', admin: true },
  'admin-salary': { path: '/admin/salary', label: '薪資設定', admin: true },
  'admin-audit': { path: '/admin/audit-logs', label: '操作紀錄', admin: true }, ...Object.fromEntries(lists.filter(([path]) => typeof path === 'string').map(([path, tab, label]) => [tab, { path, label }])),
  'admin-attendance-review': { path: '/admin/hr/attendance', label: '出勤管理', admin: true },
  'student-analysis': { path: '/cramschool/student-attendance-analysis', label: '學生出缺勤分析', admin: true },
  timetable: { path: '/cramschool/timetable', label: '校務課表' },
  fees: { path: '/cramschool/payment', label: '課程收費', admin: true },
  billing: { path: '/cramschool/tuition/students', label: '學生帳務', admin: true },
  cashflow: { path: '/cramschool/tuition/cashflow', label: '收退費對帳', admin: true },
  makeups: { path: '/cramschool/makeups', label: '學生請假與補課', admin: true },
  about: { path: '/cramschool/introduction', label: '關於系統' } }

function splitLocal(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\\\x00-\x20\x7f#]/.test(value)) return null
  const i = value.indexOf('?')
  const path = i < 0 ? value : value.slice(0, i)
  // 不讓 URL parser 正規化外部網址、編碼斜線或 dot segments。
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\/?$/.test(path)) return null
  return { path: path.replace(/\/$/, ''), query: new URLSearchParams(i < 0 ? '' : value.slice(i + 1)) }
}

function listInfo(path, admin) {
  if (!admin && (path.startsWith('/admin/') || path === '/cramschool/payment' || path === '/cramschool/tuition/students')) return null
  for (const [pattern, tab, label, keys] of lists) {
    const match = typeof pattern === 'string' ? (path === pattern ? [] : null) : pattern.exec(path)
    if (match && (!match[1] || id(match[1]))) return { path, tab, label, keys, entity: match[1] }
  }
  return null
}

function cleanList(value, admin) {
  const parsed = splitLocal(value)
  if (!parsed) return null
  const info = listInfo(parsed.path, admin)
  if (!info) return null
  const query = new URLSearchParams()
  for (const key of info.keys) {
    const values = parsed.query.getAll(key)
    if (values.length !== 1 || !fields[key](values[0]) || /[\x00-\x1f\x7f]/.test(values[0])) continue
    if (key === 'courseId' && values[0] === 'none' && info.tab !== 'admin-students') continue
    if (key === 'status') {
      const allowed = info.tab === 'admin-students' ? ['all','active','left'] : info.tab === 'admin-teachers' ? ['1', '2', '3']
        : info.tab === 'billing' ? Object.keys(studentTuitionStatus) : info.path === '/cramschool/diaries' ? ['all','active','closed'] : ['scheduled', 'completed', 'cancelled']
      if (!allowed.includes(values[0])) continue
    }
    query.set(key, values[0])
  }
  return { ...info, href: withQuery(info.path, query) }
}

function withQuery(path, query) {
  return query.size ? `${path}?${query}` : path
}

function targetScope(path, admin) {
  if (path.startsWith('/admin/') && !admin) return null
  const nested = /^\/(admin\/courses|cramschool\/attend\/courses|cramschool\/courses)\/([1-9]\d*)(?:\/(.*))?$/.exec(path)
  if (nested && id(nested[2])) {
    if (nested[1] === 'admin/courses') return { tab: 'admin-courses', entity: nested[2] }
    if (nested[1] === 'cramschool/attend/courses') return { tab: 'attendance', entity: nested[2] }
    if (/^diaries(?:\/|$)/.test(nested[3] || '')) return { tab: 'diaries', entity: nested[2] }
    return { tab: 'courses', entity: nested[2] }
  }
  if (/^\/users\/[1-9]\d*(?:\/edit)?$/.test(path)) return { tab: 'teachers' }
  for (const [root, tab] of lists) {
    if (typeof root === 'string' && (path === root || path.startsWith(`${root}/`))) return { tab }
  }
  return null
}

function compatible(list, path, admin) {
  const target = targetScope(path, admin)
  // 課程列表亦為班級教師日誌的合法入口，只允許此特定跨分類導覽。
  const courseToDiary = (list?.path === '/cramschool/courses' || (admin && list?.path === '/admin/courses')) && target?.tab === 'diaries' && Boolean(target.entity)
  const adminTeaching = admin && ((list?.path === '/admin/courses' && target?.tab === 'courses') || (list?.path === '/admin/students' && target?.tab === 'students'))
  return Boolean(list && target && (list.tab === target.tab || courseToDiary || adminTeaching) && (!list.entity || list.entity === target.entity))
}

function navigationFor(originalUrl, admin, method = 'GET') {
  const parsed = splitLocal(originalUrl)
  if (!parsed) return { admin }
  const one = key => parsed.query.getAll(key).length === 1 ? cleanList(parsed.query.get(key), admin) : null
  const root = one('navFrom')
  const parent = one('navParent')
  const current = method === 'GET' ? cleanList(originalUrl, admin) : null
  // 舊學生詳細頁仍接受 page/courseId/q，維持既有外部連結相容。
  const studentRoot = /^\/(admin|cramschool)\/students\/[1-9]\d*(?:\/.*)?$/.exec(parsed.path)
  const legacy = studentRoot ? cleanList(withQuery(`/${studentRoot[1]}/students`, parsed.query), admin) : null
  return { admin, path: parsed.path, current,
    root: compatible(root, parsed.path, admin) && !root.entity ? root : legacy,
    parent: compatible(parent, parsed.path, admin) && parent.entity && parent.path !== parsed.path ? parent : null }
}

function navigationUrl(context, target) {
  const parsed = splitLocal(target)
  if (!parsed) return target // 呼叫者只可傳入既有可信任的 Route；不接受使用者提供的目標。
  const { admin, current, root, parent } = context || {}
  const source = current && !current.entity ? current : root
  const near = current?.entity ? current : parent
  parsed.query.delete('navFrom')
  parsed.query.delete('navParent')
  if (compatible(source, parsed.path, admin)) parsed.query.set('navFrom', source.href)
  if (compatible(near, parsed.path, admin) && near.path !== parsed.path) parsed.query.set('navParent', near.href)
  return withQuery(parsed.path, parsed.query)
}

function paginationUrl(context, target) {
  return navigationUrl({ ...context, current: null, root: context?.root?.path === context?.path ? null : context?.root }, target)
}

function returnUrl(context, fallback) {
  if (context?.admin && ['/cramschool/courses','/cramschool/students'].includes(fallback)) {
    const legacy = context.root?.path === fallback ? splitLocal(context.root.href) : null
    fallback = fallback.replace('/cramschool/','/admin/')
    if (legacy) return withQuery(fallback, legacy.query)
  }
  const parsed = splitLocal(fallback)
  if (!parsed) return fallback
  const match = [context?.parent, context?.root].find(item => item?.path === parsed.path)
  if (!match) return navigationUrl(context, fallback)
  // 返回父列表時保留上層列表；返回根列表時不再附加自身。
  if (match.entity && context.root) {
    const target = splitLocal(match.href)
    target.query.set('navFrom', context.root.href)
    return withQuery(target.path, target.query)
  }
  return match.href
}

function breadcrumbs(page, nav, admin, viewContext = {}) {
  const trail = []
  const adminPage = page.tab.startsWith('admin-') || ['accounts', 'extra-fees', 'makeups'].includes(page.tab)
  const home = { path: '/cramschool', label: '校務總覽' }
  if (page.tab !== 'home' && page.tab !== 'admin-home') {
    if (adminPage && admin && page.breadcrumbGroup) trail.push({ label: page.breadcrumbGroup })
    else trail.push({ href: home.path, label: home.label })
  }
  if (['work-shifts','work-clock','work-attendance','work-leaves','own-payroll'].includes(page.tab)) trail.push({href:'/employee',label:'我的出勤與薪資'})
  if (admin && ['admin-teachers','admin-hr-schedule','admin-hr-requests','admin-attendance-review','admin-payroll','admin-salary'].includes(page.tab)) trail.push({href:'/admin/hr',label:'人事管理'})
  const root = admin && (page.tab === 'courses' || (page.tab === 'diaries' && nav?.root?.path === '/admin/courses')) ? navRoots['admin-courses']
    : admin && page.tab === 'students' ? navRoots['admin-students']
    : page.tab === 'diaries' && nav?.root?.path === '/cramschool/courses' ? navRoots.courses : navRoots[page.tab]
  if (root && (!root.admin || admin) && (!root.path.startsWith('/admin/') || admin) && nav?.path !== root.path && root.label !== page.title) {
    // 帳務保留既有 Controller 已驗證的月份/分頁，不重新定義帳務流程。
    const existing = ['fees', 'billing'].includes(page.tab) && admin ? cleanList(viewContext.backUrl, admin) : null
    const billingMonth = viewContext.billingMonth || viewContext.bill?.billingMonth || viewContext.group?.billingMonth
    const fallback = ['fees', 'billing'].includes(page.tab) && admin && typeof billingMonth === 'string' && month(billingMonth)
      ? `${root.path}?billingMonth=${billingMonth}` : root.path
    trail.push({ href: existing?.path === root.path ? existing.href : returnUrl(nav, fallback), label: root.label })
  }
  if (admin && page.tab === 'admin-teachers') {
    const person = /^\/admin\/teachers\/([1-9]\d*)\/.+$/.exec(nav?.path || '')
    if (person && id(person[1])) trail.push({ href:navigationUrl(nav,`/admin/teachers/${person[1]}`), label:'員工基本資料' })
  }
  // 庫存明細與移轉從直接網址進入時也能回到正確的班級／教材。
  // 路徑識別碼僅用於導覽；各頁面仍由 inventoryService 驗證存取權限。
  if (page.tab === 'inventory') {
    const match = /^\/cramschool\/inventory\/([1-9]\d*)\/([1-9]\d*)(\/transfer)?$/.exec(nav?.path || '')
    if (match && id(match[1]) && id(match[2])) {
      const coursePath = `/cramschool/inventory/${match[1]}`
      trail.push({ href: coursePath, label: '班級教材庫存' })
      if (match[3]) trail.push({ href: `${coursePath}/${match[2]}`, label: '教材異動紀錄' })
    }
  }
  const scope = nav?.path && targetScope(nav.path, admin)
  const parentPath = scope?.entity && ({
    'admin-courses': `/admin/courses/${scope.entity}/calendar`,
    attendance: `/cramschool/attend/courses/${scope.entity}/sessions`,
    diaries: `/cramschool/courses/${scope.entity}/diaries`
  })[page.tab]
  const isCalendarChild = page.tab !== 'admin-courses' || /\/(calendar|sessions)(?:\/|$)/.test(nav?.path || '')
  const parent = nav?.parent || (parentPath && isCalendarChild && cleanList(parentPath, admin))
  if (parent && nav?.path !== parent.path && parent.tab === page.tab && parent.label !== page.title) {
    trail.push({ href: returnUrl(nav, parent.path), label: parent.label })
  }
  return [...trail, { label: page.title, current: true }]
}

function workspaceNavigation(req, res, next) {
  res.locals.workspaceNav = navigationFor(req.originalUrl, hasAdminRole(req.user), req.method)
  next()
}

module.exports = { navigationFor, navigationUrl, paginationUrl, returnUrl, breadcrumbs, workspaceNavigation, hasAdminRole }
