const { COURSE_TIMES } = require('../constants/courseOptions')
const minutes = new Set(Object.values(COURSE_TIMES).map(Number))
function sessionDuration(startAt, endAt) {
  if (!(startAt instanceof Date) || !(endAt instanceof Date)) return NaN
  return (endAt.getTime() - startAt.getTime()) / 60000
}
function isAllowedSessionDuration(startAt, endAt) { return minutes.has(sessionDuration(startAt, endAt)) }
module.exports = { sessionDuration, isAllowedSessionDuration }
