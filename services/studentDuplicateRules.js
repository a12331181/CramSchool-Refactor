const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto')
const secret = randomBytes(32)
const text = v => typeof v === 'string' ? v.trim().normalize('NFKC') : ''
const phone = v => text(v).replace(/[^0-9]/g, '')
function duplicateCandidates(profile, rows) {
  return rows.flatMap(row => {
    const sameName = text(row.name) === text(profile.name)
    const samePhone = phone(profile.tel) !== '' && phone(row.tel) === phone(profile.tel)
    if (!sameName && !samePhone) return []
    return [{ id: row.id, studentNo: row.studentNo, name: row.name, grade: row.grade, status: row.status,
      match: sameName && row.birth === profile.birth ? '姓名及生日相同' : sameName && samePhone ? '姓名及電話相同' : sameName ? '姓名相同' : '電話相同' }]
  }).sort((a,b)=>a.id-b.id)
}
function duplicateToken(profile, candidates, actorId, rows) {
  // Bind original comparison evidence without returning raw phone or birth dates to the form.
  const ids = new Set(candidates.map(candidate => candidate.id))
  const evidence = rows.filter(row => ids.has(row.id)).sort((a,b)=>a.id-b.id).map(row => [row.id,row.version,row.name,row.birth,row.tel])
  return createHmac('sha256',secret).update(JSON.stringify([actorId, profile, candidates, evidence])).digest('hex')
}
function matchesDuplicateToken(value, expected) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) && timingSafeEqual(Buffer.from(value,'hex'),Buffer.from(expected,'hex'))
}
module.exports = {duplicateCandidates, duplicateToken, matchesDuplicateToken}
