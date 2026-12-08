const { SEX_OPTIONS } = require('../constants/profileOptions')
const { getTaipeiDate, isTaipeiDateKey } = require('../utils/date')

const legacy = ['一','二','三','四','五','六','七','八','九'].map(n => `${n}年級`)
const labels = [...legacy.slice(0,6).map(g => `國小${g}`), '國中一年級','國中二年級','國中三年級']
const STUDENT_GRADE_OPTIONS = Object.freeze([
  ...['幼兒園小班','幼兒園中班','幼兒園大班'].map(value => ({ value, label:value })),
  ...legacy.map((value,i) => ({value,label:labels[i]})),
  ...['高中一年級','高中二年級','高中三年級','其他'].map(value=>({value,label:value}))
].map(Object.freeze))
const limits = Object.freeze({name:50,school:100,tel:30,address:255})
const required = ['name','sex','birth','school','grade','tel','address']
const MAX_VERSION = 4294967295

function normalizeStudentProfile(input, {partial=false, now=new Date()}={}) {
  const values = {}, invalid = []
  for (const key of required) {
    const raw = input[key]
    if (partial && raw === undefined) continue
    if (typeof raw !== 'string' || !raw.trim()) { invalid.push(key); continue }
    const value = raw.trim()
    let valid = !limits[key] || Array.from(value).length <= limits[key]
    if (key === 'sex') valid = SEX_OPTIONS.includes(value)
    if (key === 'birth') valid = isTaipeiDateKey(value) && value <= getTaipeiDate(now)
    if (key === 'tel') valid = valid && /^\+?[0-9() -]+$/.test(value) && /[0-9]/.test(value)
    if (key === 'grade') {
      const grade = STUDENT_GRADE_OPTIONS.find(g=>g.value===value || g.label===value)
      if (grade) { values[key]=grade.value; continue }
      valid=false
    }
    if (valid) values[key]=value
    else invalid.push(key)
  }
  return { values, invalid }
}
function readStudentVersion(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) return NaN
  const n=Number(value)
  return Number.isSafeInteger(n) && n < MAX_VERSION ? n : NaN
}
function studentGradeLabel(value) {
  return STUDENT_GRADE_OPTIONS.find(g=>g.value===value||g.label===value)?.label ?? (typeof value==='string'&&value.trim()?`${value}（待核對）`:'待核對')
}
module.exports = { STUDENT_GRADE_OPTIONS, normalizeStudentProfile, readStudentVersion, studentGradeLabel, MAX_VERSION }
