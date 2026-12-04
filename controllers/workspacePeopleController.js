const { isEnabled, isEffectiveAdmin } = require('../utils/accountLifecycle')
const { getTaipeiDate } = require('../utils/date')
const { effectivePolicy } = require('../utils/workPolicy')
const { LABELS } = require('../constants/workPolicy')
const { sendPageError } = require('../utils/pageError')

function createWorkspacePeopleController({ Teacher, TeacherWorkPolicy, workforcePending, payrollReminders, personalOverview, today = getTaipeiDate }) {
  async function employee(req, res) {
    if (!isEnabled(req.user)) return sendPageError(res, 403)
    const teacher = await Teacher.findOne({ where: { UserId: req.user.id }, attributes: ['id', 'name', 'status'], raw: true })
    const day = today()
    let policy = null
    if (teacher) policy = effectivePolicy(await TeacherWorkPolicy.findAll({ where: { TeacherId: teacher.id }, attributes: ['id', 'effectiveOn', 'mode'], raw: true }), day)
    const overview = teacher && personalOverview ? await personalOverview(req.user, day, policy?.id) : null
    res.set('Cache-Control', 'no-store')
    return res.render('employee/index', { layout: 'workspace', teacher, overview, workMode: LABELS[policy?.mode] ?? '尚未設定', teachingOnly: policy?.mode === 'teaching_only', today: day })
  }
  async function hr(req, res) {
    if (!isEffectiveAdmin(req.user)) return sendPageError(res, 403)
    const [workforce, payroll] = await Promise.all([workforcePending(req.user), payrollReminders(req.user)])
    res.set('Cache-Control', 'no-store')
    return res.render('admin/hr/index', { layout: 'workspace', workforce, payroll })
  }
  return { employee, hr }
}
function controller() {
  return createWorkspacePeopleController({ ...require('../models'), personalOverview: (viewer,day,policyId) => require('../services/employeeOverviewService').employeeOverviewService().summary(viewer,day,policyId), workforcePending: viewer => require('../services/workforcePendingService').workforcePendingService().summary(viewer), payrollReminders: viewer => require('../services/payrollFinanceService').payrollFinanceService().reminders(viewer) })
}
module.exports = { createWorkspacePeopleController, employee: (req,res) => controller().employee(req,res), hr: (req,res) => controller().hr(req,res) }
