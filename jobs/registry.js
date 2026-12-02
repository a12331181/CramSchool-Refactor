// 每分鐘執行：班表、每月支出及已結束月份薪資草稿；不產生虛構打卡或正式發薪。
module.exports = Object.freeze([
  Object.freeze({ name: 'generate-teacher-shifts', run: options => require('../services/shiftService').shiftService().run(options) }),
  Object.freeze({ name: 'generate-expense-obligations', run: options => require('../services/expenseGenerationService').expenseGenerationService().run(options) }),
  Object.freeze({ name: 'generate-payroll-drafts', run: options => require('../services/payrollStatementService').payrollStatementService().run(options) })
])
