const { formatReferenceLabel } = require('../utils/referenceLabel')

const { navigationUrl, paginationUrl, returnUrl } = require('../utils/workspaceNavigation')

function route(segments) {
  return segments.slice(0, -1).join('')
}

module.exports = {
  navHref: (context, ...segments) => navigationUrl(context.workspaceNav, route(segments)),
  navPage: (context, target) => paginationUrl(context.workspaceNav, target),
  navBack: (context, ...segments) => returnUrl(context.workspaceNav, route(segments)),
  workspacePage: require('./workspace-pages'),
  workspaceMenu: require('./workspace-menu'),
  workspaceSection: require('./workspace-menu').workspaceSection,
  referenceLabel: formatReferenceLabel,
  studentGradeLabel: require('../services/studentProfileRules').studentGradeLabel,
  studentAvatar: sex => `/assets/workspace/avatars/${sex === '女' ? 'female' : sex === '男' ? 'male' : 'neutral'}.png`,
  initial: value => Array.from(String(value ?? '').trim())[0] ?? '・',
  ifCond: function (a, b, options) {
    if (a === b) {
      return options.fn(this)
      }
    return options.inverse(this)
  }
}