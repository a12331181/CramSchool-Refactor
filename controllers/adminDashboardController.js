// 呈現管理員的後台首頁與校務入口。

const { schoolPendingService } = require('../services/schoolPendingService')
const { workforcePendingService } = require('../services/workforcePendingService')

const { inventoryService } = require('../services/inventoryService')

const {payrollFinanceService}=require('../services/payrollFinanceService')
const {operatingCashflowService}=require('../services/operatingCashflowService')

const adminDashboardController = {
  getAdminDashboardPage: async (req, res) => {
    const [workforcePending,schoolPending,inventoryReminders,expenseReminders,payrollReminders]=await Promise.all([workforcePendingService().summary(req.user),schoolPendingService().summary(req.user),inventoryService().reminders(req.user),operatingCashflowService().reminders(req.user),payrollFinanceService().reminders(req.user)])
    return res.render('admin/dashboard', {
      layout: 'workspace', workspaceTitle: '後台總覽', activeNav: 'admin-home', workforcePending,schoolPending,inventoryReminders,expenseReminders,payrollReminders
    })
  }
}

module.exports = adminDashboardController
