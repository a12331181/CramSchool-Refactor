// 呈現管理員的後台首頁與校務入口。

const { schoolPendingService } = require('../services/schoolPendingService')
const { workforcePendingService } = require('../services/workforcePendingService')

const { inventoryService } = require('../services/inventoryService')

const adminDashboardController = {
  getAdminDashboardPage: async (req, res) => {
    const [workforcePending,schoolPending,inventoryReminders]=await Promise.all([workforcePendingService().summary(req.user),schoolPendingService().summary(req.user),inventoryService().reminders(req.user)])
    return res.render('admin/dashboard', {
      layout: 'workspace', workspaceTitle: '後台總覽', activeNav: 'admin-home', workforcePending,schoolPending,inventoryReminders
    })
  }
}

module.exports = adminDashboardController
