const { hasAdminRole } = require('../utils/workspaceNavigation')

// One business-oriented entry per function; legacy read/write routes retain their own authorization.
const entry = (tab, href, label, icon, aliases = []) => ({ tab, href, label, icon, aliases })
function workspaceMenu(user, activeTab) {
  const admin = hasAdminRole(user)
  const groups = [
    { key: 'teaching', label: '教務', icon: 'book', items: [
      entry('timetable', '/cramschool/timetable', '校務課表', 'calendar'),
      admin ? entry('admin-courses', '/admin/courses', '課程管理', 'book', ['courses']) : entry('courses', '/cramschool/courses', '課程列表', 'book'),
      admin ? entry('admin-students', '/admin/students', '學生管理', 'users', ['students']) : entry('students', '/cramschool/students', '學生名單', 'users'),
      entry('attendance', '/cramschool/attend', '課程點名', 'checklist'),
      entry('diaries', '/cramschool/diaries', '教師日誌總覽入口', 'journal'),
      ...(admin ? [entry('makeups', '/cramschool/makeups', '學生請假與補課', 'calendar'), entry('student-analysis', '/cramschool/student-attendance-analysis', '學生出缺勤分析', 'checklist')] : []),
      entry('inventory', '/cramschool/inventory', '教材庫存', 'book')
    ] },
    { key: 'school', label: '校務', icon: 'meeting', items: [
      ...(admin ? [entry('admin-announcements', '/admin/announcements', '公告管理', 'info')] : []),
      entry('meetings', '/cramschool/meetings', '會議紀錄', 'meeting'),
      ...(admin ? [entry('admin-classrooms', '/admin/classrooms', '教室管理', 'calendar')] : [])
    ] },
    { key: 'people', label: '人事', icon: 'teacher', items: [
      entry('teachers', '/cramschool/teachers', '教師名單', 'teacher'),
      entry('employee', '/employee', '我的出勤與薪資', 'wallet', ['work-clock','work-attendance','work-leaves','work-shifts','own-payroll']),
      ...(admin ? [entry('hr', '/admin/hr', '人事管理', 'users', ['admin-teachers','admin-hr-schedule','admin-hr-requests','admin-attendance-review','admin-payroll','admin-salary'])] : [])
    ] },
    ...(admin ? [
      { key: 'finance', label: '財務', icon: 'wallet', items: [entry('fees','/cramschool/payment','課程收費','wallet'),entry('billing','/cramschool/tuition/students','學生帳務','receipt'),entry('cashflow','/cramschool/tuition/cashflow','收退費對帳','flow'),entry('expenses','/admin/expenses','營運支出','receipt'),entry('operating-report','/admin/expenses/report','營運收支月報','receipt')] },
      { key: 'settings', label: '系統設定', icon: 'settings', items: [entry('admin-course-prefixes','/admin/course-prefixes','課程編號設定','book'),entry('extra-fees','/admin/extrafees','額外費用設定','receipt'),entry('accounts','/admin/users','帳號管理','key'),entry('admin-audit','/admin/audit-logs','操作紀錄','journal')] }
    ] : [])
  ]
  const mark = item => ({ ...item, active: item.tab === activeTab || item.aliases.includes(activeTab) })
  return { home: mark(entry('home','/cramschool','校務總覽','grid',['admin-home'])), groups: groups.map(group => {
    const items = group.items.map(mark)
    return { ...group, items, active: items.some(item => item.active) }
  }), about: mark(entry('about','/cramschool/introduction','關於系統','info')) }
}
module.exports = workspaceMenu

// Local tabs preserve the existing endpoints, forms, and domain authorization.
function workspaceSection(user, tab, context) {
  const own = ['employee','work-shifts','work-clock','work-attendance','work-leaves','own-payroll']
  const admin = ['hr','admin-teachers','admin-hr-schedule','admin-hr-requests','admin-attendance-review','admin-payroll','admin-salary']
  let items
  if (own.includes(tab)) {
    // A non-teacher can open the landing page but has no personal workforce records.
    items = [entry('employee','/employee','總覽','grid')]
    if (tab !== 'employee' || context.teacher) items.push(entry('work-shifts','/cramschool/teachers/work-shifts','工作班表','calendar'),entry('work-attendance','/cramschool/teachers/work-attendance','出勤紀錄','checklist',['work-clock']),entry('work-leaves','/cramschool/teachers/work-leaves','請假與補登','calendar'),entry('own-payroll','/cramschool/teachers/payroll','薪資單','wallet'))
  } else if (admin.includes(tab) && hasAdminRole(user)) {
    items = [entry('hr','/admin/hr','總覽','grid'),entry('admin-teachers','/admin/teachers','員工管理','teacher'),entry('admin-hr-schedule','/admin/hr/schedule','排班管理','calendar'),entry('admin-attendance-review','/admin/hr/attendance','出勤管理','checklist'),entry('admin-hr-requests','/admin/hr/requests','申請審核','checklist'),entry('admin-payroll','/admin/salary/statements','薪資管理','wallet'),entry('admin-salary','/admin/salary','薪資設定','settings')]
  } else return []
  return items.map(item => ({ ...item, active: item.tab === tab || item.aliases.includes(tab) }))
}
module.exports.workspaceSection = workspaceSection
