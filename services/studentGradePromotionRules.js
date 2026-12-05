const { STUDENT_GRADE_OPTIONS, MAX_VERSION } = require('./studentProfileRules')
const { getTaipeiDate } = require('../utils/date')
const STUDENT_STATUS = require('../constants/studentStatus')
const MAX_BATCH = 500
function currentSchoolYear(now = new Date()) {
  const [year, month] = getTaipeiDate(now).split('-').map(Number)
  return year - 1911 - (month < 8 ? 1 : 0)
}
function promotionFor(student, year) {
  if (student.status !== STUDENT_STATUS.ACTIVE) return null
  if (student.lastGradePromotionSchoolYear != null && (!Number.isInteger(student.lastGradePromotionSchoolYear) || student.lastGradePromotionSchoolYear >= year)) return null
  if (!Number.isInteger(student.version) || student.version < 0 || student.version >= MAX_VERSION) return null
  const index = STUDENT_GRADE_OPTIONS.findIndex(o=>o.value===student.grade || o.label===student.grade)
  if (index < 0 || index >= STUDENT_GRADE_OPTIONS.length - 2) return null
  const from = STUDENT_GRADE_OPTIONS[index], to = STUDENT_GRADE_OPTIONS[index+1]
  return { id:student.id, studentNo:student.studentNo, name:student.name, from:from.label, to:to.label, nextGrade:to.value, version:student.version, selection:`${student.id}:${student.version}` }
}
function parsePromotionSelection(raw) {
  const values = typeof raw === 'string' ? [raw] : raw
  if (!Array.isArray(values) || !values.length || values.length > MAX_BATCH) return null
  const result = new Map()
  for (const value of values) {
    if (typeof value !== 'string' || !/^[1-9]\d*:(0|[1-9]\d*)$/.test(value)) return null
    const [id, version] = value.split(':').map(Number)
    if (!Number.isSafeInteger(id) || !Number.isInteger(version) || version >= MAX_VERSION || result.has(id)) return null
    result.set(id,version)
  }
  return result
}
module.exports = {currentSchoolYear,promotionFor,parsePromotionSelection,MAX_BATCH}
