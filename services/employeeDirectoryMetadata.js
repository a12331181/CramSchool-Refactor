const { latest, active } = require('./salaryAgreementRules')
const { effectivePolicy } = require('../utils/workPolicy')
const { LABELS } = require('../constants/workPolicy')
const PAY_LABELS = Object.freeze({ monthly: '固定月薪', work_hour: '工作時薪', lesson: '堂薪', teaching_hour: '授課鐘點', revenue_share: '學費分潤', lecturer: '講師費', monthly_coverage: '月薪涵蓋' })

// Labels describe configured, effective agreements, not accrued pay or entitlement.
// A course monthly agreement with zero rate is coverage, not a separate monthly salary.
function metadata(agreements, policies, date) {
  const result = new Map()
  const ensure = id => { if (!result.has(id)) result.set(id, { agreements: [], policies: [] }); return result.get(id) }
  for (const row of agreements) ensure(row.TeacherId).agreements.push(row)
  for (const row of policies) ensure(row.TeacherId).policies.push(row)
  for (const [id, row] of result) {
    const scopes = new Set(row.agreements.map(a => a.scope))
    const kinds = new Set()
    for (const scope of scopes) {
      const current = active(latest(row.agreements, scope, date))
      if (!current) continue
      const kind = current.kind === 'monthly' && scope.startsWith('course:') ? 'monthly_coverage' : current.kind
      if (Object.hasOwn(PAY_LABELS, kind)) kinds.add(kind)
    }
    const mode = effectivePolicy(row.policies, date)?.mode ?? ''
    result.set(id, { payKinds: [...kinds].sort((a,b)=>Object.keys(PAY_LABELS).indexOf(a)-Object.keys(PAY_LABELS).indexOf(b)), mode })
  }
  return result
}
function present(row = {}) { return { payKinds: row.payKinds ?? [], payTags: (row.payKinds ?? []).map(k=>PAY_LABELS[k]), workMode: LABELS[row.mode] ?? '尚未設定' } }
function matchingIds(map, payKind, workMode) { return [...map].filter(([,r])=>(!payKind||r.payKinds.includes(payKind))&&(!workMode||r.mode===workMode)).map(([id])=>id) }
module.exports = { metadata, present, matchingIds, PAY_LABELS }
