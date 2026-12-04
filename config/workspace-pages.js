const { breadcrumbs, hasAdminRole } = require('../utils/workspaceNavigation')

const pages = {
  'employee/actual-work': { tab: 'work-attendance', icon: 'checklist', title: '實際工作時間確認' },
  'employee/index': { tab: 'employee', icon: 'wallet', title: '我的出勤與薪資' },
  'admin/hr/requests': { tab: 'admin-hr-requests', icon: 'checklist', title: '申請審核' },
  'teachers/work-attendance-overview': { tab: 'admin-attendance-review', icon: 'checklist', title: '出勤管理' },
  'admin/hr/schedule': { tab: 'admin-hr-schedule', icon: 'calendar', title: '排班管理' },
  'admin/hr/index': { tab: 'hr', icon: 'users', title: '人事管理' },
  'admin/audit/index': { tab: 'admin-audit', icon: 'journal', title: '操作紀錄' },
  'admin/expenses/report': {tab:'operating-report',icon:'receipt',title:'營運收支月報'},
  'admin/expenses/detail': {tab:'expenses',icon:'receipt',title:'支出明細'},
  'admin/expenses/index': {tab:'expenses',icon:'receipt',title:'營運支出'},
  'inventory/courses': {tab:'inventory',icon:'book',title:'教材庫存'},
  'inventory/course': {tab:'inventory',icon:'book',title:'班級教材庫存'},
  'inventory/transfer': {tab:'inventory',icon:'book',title:'跨班教材移轉'},
  'inventory/item': {tab:'inventory',icon:'book',title:'教材異動紀錄'},
  'school/makeup-student-confirm': { tab: 'makeups', icon: 'calendar', title: '補課學生衝堂確認' },
  'school/makeups': { tab: 'makeups', icon: 'calendar', title: '學生請假與補課' },
  'school/student-attendance-analysis': { tab: 'student-analysis', icon: 'checklist', title: '學生出缺勤分析' },
  'school/schedule/index': { tab: 'timetable', icon: 'calendar', title: '校務課表' },
  'school/schedule/conflicts': { tab: 'timetable', icon: 'calendar', title: '核對衝堂學生' },
  'admin/announcements/index': { tab: 'admin-announcements', breadcrumbGroup: '校務', icon: 'info', title: '公告管理' },
  'admin/announcements/create': { tab: 'admin-announcements', breadcrumbGroup: '校務', icon: 'info', title: '新增公告' },
  'admin/announcements/edit': { tab: 'admin-announcements', breadcrumbGroup: '校務', icon: 'info', title: '修改公告' },
  'admin/announcements/detail': { tab: 'admin-announcements', breadcrumbGroup: '校務', icon: 'info', title: '公告內容' },
  'school/home': { tab: 'home', icon: 'grid', title: '校務總覽' },
  'courses/index': { tab: 'courses', icon: 'book', title: '課程列表' },
  'courses/calendar': { tab: 'courses', icon: 'book', title: '課程行事曆' },
  'courses/students': { tab: 'courses', icon: 'book', title: '課程學生名單' },
  'students/index': { tab: 'students', icon: 'users', title: '學生名單' },
  'students/detail': { tab: 'students', icon: 'users', title: '學生基本資料' },
  'students/attendance': { tab: 'students', icon: 'users', title: '學生出缺席紀錄' },
  'teachers/work-shifts': { tab: 'work-shifts', icon: 'calendar', title: '工作班表' },
  'teachers/index': { tab: 'teachers', icon: 'teacher', title: '教師名單' },
  'account/profile': { tab: 'teachers', icon: 'teacher', title: '教師基本資料' },
  'account/edit-profile': { tab: 'teachers', icon: 'teacher', title: '編輯個人資料' },
  'attendance/index': { tab: 'attendance', icon: 'checklist', title: ctx => ctx.isAdmin ? '課程點名' : '我的授課課程' },
  'attendance/course-sessions': { tab: 'attendance', icon: 'checklist', title: '課堂點名' },
  'attendance/roster': { tab: 'attendance', icon: 'checklist', title: '本堂學生名單' },
  'attendance/history': { tab: 'attendance', icon: 'checklist', title: '點名更正紀錄' },
  'school/diaries/index': { tab: 'diaries', icon: 'journal', title: '教師日誌總覽入口' },
  'school/diaries/course-list': { tab: 'diaries', icon: 'journal', title: '教師日誌列表' },
  'school/diaries/create': { tab: 'diaries', icon: 'journal', title: '建立教師日誌' },
  'school/diaries/edit': { tab: 'diaries', icon: 'journal', title: '修改教師日誌' },
  'school/diaries/detail': { tab: 'diaries', icon: 'journal', title: '教師日誌內容' },
  'school/meetings/index': { tab: 'meetings', icon: 'meeting', title: '會議紀錄' },
  'school/meetings/create': { tab: 'meetings', icon: 'meeting', title: '建立會議紀錄' },
  'school/meetings/edit': { tab: 'meetings', icon: 'meeting', title: '修改會議' },
  'school/meetings/detail': { tab: 'meetings', icon: 'meeting', title: '會議內容' },
  'school/introduction': { tab: 'about', icon: 'info', title: '關於系統' },
  'admin/courses/index': { tab: 'admin-courses', icon: 'book', title: '課程管理' },
  'admin/courses/form': { tab: 'admin-courses', icon: 'book', title: ctx => ctx.course ? '編輯課程' : '建立課程' },
  'admin/calendars/index': { tab: 'admin-courses', icon: 'book', title: '課程行事曆' },
  'admin/calendars/create': { tab: 'admin-courses', icon: 'book', title: '新增課堂' },
  'admin/calendars/create-batch': { tab: 'admin-courses', icon: 'book', title: '批次新增課堂' },
  'admin/calendars/edit': { tab: 'admin-courses', icon: 'book', title: '修改原課堂紀錄' },
  'admin/students/detail': { tab: 'admin-students', icon: 'id', title: '學生基本資料' },
  'admin/students/form': { tab: 'admin-students', icon: 'id', title: ctx => ctx.student ? '編輯學生資料' : '新增學生' },
  'admin/students/enrollment': { tab: 'admin-students', icon: 'id', title: '學生選課' },
  'admin/teachers/index': { tab: 'admin-teachers', icon: 'teacher', title: '員工管理' },
  'admin/teachers/salary': { tab: 'admin-teachers', icon: 'wallet', title: '員工薪資設定' },
  'admin/teachers/detail': { tab: 'admin-teachers', icon: 'teacher', title: '員工基本資料' },
  'admin/teachers/work-policies': { tab: 'admin-teachers', icon: 'teacher', title: '教師工作制度' },
  'admin/teachers/edit': { tab: 'admin-teachers', icon: 'teacher', title: '編輯教師資料' },
  'admin/users/index': { tab: 'accounts', icon: 'key', title: '帳號管理' },
  'admin/users/password-reset': { tab: 'accounts', icon: 'key', title: '一次性密碼重設' },
  'admin/users/invitation': { tab: 'accounts', icon: 'key', title: '教師註冊邀請' },
  'admin/extra-fees/index': { tab: 'extra-fees', icon: 'receipt', title: '額外費用設定' },
  'admin/extra-fees/form': { tab: 'extra-fees', icon: 'receipt', title: ctx => ctx.extrafee ? '修改額外費用' : '建立新的額外費用' },
  'tuition/course-overview': { tab: 'fees', icon: 'wallet', title: '課程收費列表' },
  'tuition/course-monthly-list': { tab: 'fees', icon: 'wallet', title: '課程學生收費清單' },
  'tuition/course-preview': { tab: 'fees', icon: 'wallet', title: '課程學費預覽' },
  'tuition/student-list': { tab: 'billing', icon: 'receipt', title: '學生學費列表' },
  'tuition/student-preview': { tab: 'billing', icon: 'receipt', title: '學生月學費' },
  'tuition/history': { tab: 'billing', icon: 'receipt', title: '歷期學費列表' },
  'tuition/transaction-document': { tab: 'billing', icon: 'receipt', title: ctx => ctx.document.title },
  'tuition/month-document': { tab: 'billing', icon: 'receipt', title: '月度帳務明細' },
  'tuition/bill-detail': { tab: 'billing', icon: 'receipt', title: ctx => [ctx.bill?.isExtraSupplement ? '額外費用補單' : ctx.bill?.SupplementCourseId ? '課程補單' : '本期帳單', ctx.documentNo].filter(Boolean).join(' ') },
  'tuition/payment-group-form': { tab: 'billing', icon: 'receipt', title: '合併收款' },
  'tuition/payment-group-detail': { tab: 'billing', icon: 'receipt', title: ctx => '合併收款 #' + ctx.group.id },
  'tuition/cashflow': { tab: 'cashflow', icon: 'flow', title: '收退費對帳' }
}

function getWorkspacePage(view, context) {
  // Express resolves view names with the host platform's path separator.
  const name = String(view).replaceAll('\\', '/')
  const page = pages[name] ?? { tab: '', icon: 'grid', title: '校務工作台' }
  const title = typeof page.title === 'function' ? page.title(context) : page.title
  const courseHistory = name === 'tuition/history' && context.course
  const result = {
    title: context.workspaceTitle ?? title,
    tab: context.activeNav ?? (courseHistory ? 'fees' : page.tab),
    icon: courseHistory ? 'wallet' : page.icon
  }
  return { ...result, breadcrumbs: breadcrumbs({ ...result, breadcrumbGroup: page.breadcrumbGroup }, context.workspaceNav, hasAdminRole(context.user), context) }
}

module.exports = getWorkspacePage
