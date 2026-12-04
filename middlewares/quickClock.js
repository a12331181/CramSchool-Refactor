const { randomUUID } = require('node:crypto')
const { isEnabled } = require('../utils/accountLifecycle')
const { effectivePolicy } = require('../utils/workPolicy')
const { getTaipeiDate } = require('../utils/date')
const { MODES } = require('../constants/workPolicy')
const { TYPES, LABELS } = require('../utils/teacherClock')
const { wantsHtmlPage } = require('../utils/pageError')
const STATUS = require('../constants/teacherStatus')
function createQuickClock({ Teacher, TeacherWorkPolicy, today = getTaipeiDate, key = randomUUID }) {
  return async function quickClock(req, res, next) {
    if (req.method !== 'GET' || !isEnabled(req.user) || !wantsHtmlPage(req)) return next()
    const teacher = await Teacher.findOne({ where: { UserId: req.user.id }, attributes: ['id','status'], raw: true })
    if (teacher?.status === STATUS.ACTIVE) {
      const policies = await TeacherWorkPolicy.findAll({ where: { TeacherId: teacher.id }, attributes: ['mode','effectiveOn'], raw: true })
      if ([MODES.FIXED, MODES.FLEXIBLE].includes(effectivePolicy(policies, today())?.mode)) {
        res.locals.quickClock = TYPES.map(kind => ({ kind, label: LABELS[kind], key: key() }))
      }
    }
    return next()
  }
}
module.exports = { createQuickClock, quickClock: (req,res,next) => createQuickClock(require('../models'))(req,res,next) }
