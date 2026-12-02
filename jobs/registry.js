// 每週範本產生每日預定班表；不產生打卡或薪資。其他業務工作待後續註冊。
module.exports = Object.freeze([
  Object.freeze({ name: 'generate-teacher-shifts', run: options => require('../services/shiftService').shiftService().run(options) }),
  Object.freeze({ name: 'generate-expense-obligations', run: options => require('../services/expenseGenerationService').expenseGenerationService().run(options) }),
  Object.freeze({ name: 'generate-payroll-drafts', run: options => require('../services/payrollStatementService').payrollStatementService().run(options) })
])
