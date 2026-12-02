const { uniqueEndedSession } = require('../utils/legacyDiaryEligibility')
const { getTaipeiDate } = require('../utils/date')
function canWriteSessionDiary(scope, course, session, diary, now = new Date()) {
  if (!scope || scope.admin || !Number.isSafeInteger(scope.teacherId) || !course || Number(course.isActive)!==1 || !session || session.CourseId!==course.id || session.TeacherId!==scope.teacherId || !(session.startAt instanceof Date) || !Number.isFinite(session.startAt.getTime())) return false
  if (!uniqueEndedSession([session],getTaipeiDate(session.startAt),now)) return false
  return !diary || (!diary.deletedAt && diary.CalendarId===session.id && diary.CourseId===course.id && diary.TeacherId===scope.teacherId)
}
module.exports={canWriteSessionDiary}
