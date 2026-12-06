// Current student fields depend on the provenance of the particular student/course pair.
const base = ['id','studentNo','name','grade','image','teachingNote']
function studentAccess(scope, studentId, courseId) {
  if (scope?.admin) return 'admin'
  const pairs = (scope?.pairs || []).filter(p => p.StudentId === studentId && (courseId === undefined || p.CourseId === courseId))
  if (pairs.some(p => p.access === 'owner')) return 'owner'
  if (pairs.length || (scope?.leftMakeupPairs || []).some(p => p.StudentId === studentId && (courseId === undefined || p.CourseId === courseId))) return 'session'
  return null
}
function studentFields(access) {
  if (access === 'admin') return [...base,'school','tel','sex','birth','address','status','administrativeNote','version']
  if (access === 'owner') return [...base,'school','tel','version']
  return access === 'session' ? [...base] : []
}
function projectStudent(row, access) {
  return Object.fromEntries(studentFields(access).filter(k => Object.hasOwn(row,k)).map(k=>[k,row[k]]))
}
module.exports = { studentAccess, studentFields, projectStudent }
