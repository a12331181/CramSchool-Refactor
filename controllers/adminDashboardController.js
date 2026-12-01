// 呈現管理員的後台首頁與校務入口。

const { workforcePendingService } = require('../services/workforcePendingService')

const adminDashboardController = {
  getAdminDashboardPage: async (req, res) => {
    return res.render('admin/dashboard', {
      layout: 'workspace', workspaceTitle: '後台總覽', activeNav: 'admin-home', workforcePending: await workforcePendingService().summary(req.user)
    })
  }
}

module.exports = adminDashboardController
