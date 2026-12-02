// 呈現管理員的後台首頁與校務入口。

const { schoolPendingService } = require('../services/schoolPendingService')
const { workforcePendingService } = require('../services/workforcePendingService')

const adminDashboardController = {
  getAdminDashboardPage: async (req, res) => {
    const [workforcePending,schoolPending]=await Promise.all([workforcePendingService().summary(req.user),schoolPendingService().summary(req.user)])
    return res.render('admin/dashboard', {
      layout: 'workspace', workspaceTitle: '後台總覽', activeNav: 'admin-home', workforcePending,schoolPending
    })
  }
}

module.exports = adminDashboardController
