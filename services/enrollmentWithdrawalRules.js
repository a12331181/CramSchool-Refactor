const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto')
const { getConfirmedSessionEnrollment, candidateEnrollments, validInstant } = require('./courseSessionEnrollmentRules')
const { mergeSessionGrants } = require('./sessionEnrollmentGrantRules')
const { isStandaloneMakeup } = require('../utils/sessionKind')
const { classifyStudentAttendance }=require('./studentAttendanceState')
const { formatTaipeiDateTime } = require('../utils/date')
const secret = randomBytes(32)
function withdrawalToken(actorId, evidence) {
  return createHmac('sha256',secret).update(JSON.stringify([actorId,evidence])).digest('hex')
}
function acceptedToken(value, expected) {
  return typeof value==='string' && /^[a-f0-9]{64}$/.test(value) && timingSafeEqual(Buffer.from(value,'hex'),Buffer.from(expected,'hex'))
}
function withdrawalSessions({calendars,periods,grants,attends,enrollmentId,now}) {
  const past=[],future=[],ongoing=[],pending=[],review=[]
  for(const row of calendars) {
    if(row.status==='cancelled'||isStandaloneMakeup(row))continue
    const time=validInstant(row.startAt)?row.startAt:row.date
    const projected=mergeSessionGrants(periods,grants,row)
    const candidates=candidateEnrollments(projected,time)
    if(!candidates.some(r=>r.id===enrollmentId))continue
    const entry={id:row.id,time:formatTaipeiDateTime(row.startAt)||row.date||'時間待核對',version:row.version,status:row.status,startAt:row.startAt,endAt:row.endAt}
    const matched=getConfirmedSessionEnrollment(candidates,time)
    if(!validInstant(row.startAt)||!validInstant(row.endAt)||row.endAt<=row.startAt||!['scheduled','completed'].includes(row.status)||!matched){review.push(entry);continue}
    if(matched.id!==enrollmentId)continue
    const records=attends.filter(a=>a.CalendarId===row.id)
    const state=classifyStudentAttendance(row,records,matched,now.getTime())
    if(row.startAt>now){future.push(entry);if(state==='review')review.push(entry);continue}
    past.push(entry)
    if(row.endAt>now)ongoing.push(entry)
    if(state==='review')review.push(entry)
    else if(state==='unmarked')pending.push(entry)
  }
  return {past,future,ongoing,pending,review}
}
module.exports={withdrawalToken,acceptedToken,withdrawalSessions}
