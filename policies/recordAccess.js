// 舊會議及日誌只具有 TeacherId，不能從班級或全校身分猜測參與者。
const { isEnabled, isEffectiveAdmin } = require('../utils/accountLifecycle')
const { readPositiveId } = require('../utils/formNumbers')

function recordWhere(scope, where = {}) {
  if (!scope) return null
  if (scope.admin === true) return { ...where }
  return Number.isSafeInteger(scope.teacherId) && scope.teacherId > 0 ? { ...where, TeacherId: scope.teacherId } : null
}

function createRecordAccess({ Teacher, Diary, Meeting, RecordAttachment }) {
  async function getRecordScope(viewer, options = {}) {
    if (!isEnabled(viewer) || !Number.isSafeInteger(viewer.id) || viewer.id < 1) return null
    if (isEffectiveAdmin(viewer)) return { admin: true }
    const teachers = await Teacher.findAll({ attributes: ['id'], where: { UserId: viewer.id }, raw: true, limit: 2, ...options })
    return teachers.length === 1 ? { admin: false, teacherId: teachers[0].id } : null
  }

  async function getAuthorizedRecordFile({ courseId, diaryId, meetingId, fileId }, viewer) {
    const attachmentId = readPositiveId(fileId)
    const diary = diaryId !== undefined
    const meeting = meetingId !== undefined
    if (!Number.isSafeInteger(attachmentId) || diary === meeting) return null
    const parentId = readPositiveId(diary ? diaryId : meetingId)
    const course = diary ? readPositiveId(courseId) : undefined
    if (!Number.isSafeInteger(parentId) || (diary && !Number.isSafeInteger(course)) || (!diary && courseId !== undefined)) return null
    const scope = await getRecordScope(viewer)
    const where = recordWhere(scope, { id: parentId, ...(diary ? { CourseId: course } : {}) })
    if (!where) return null
    // 先確認父紀錄及其作者，未授權時不可讀取附件 BLOB。
    const parent = await (diary ? Diary : Meeting).findOne({ attributes: ['id'], where, raw: true })
    if (!parent) return null
    return RecordAttachment.unscoped().findOne({
      attributes: ['id', 'name', 'mime', 'data'],
      where: { id: attachmentId, DiaryId: diary ? parentId : null, MeetingId: meeting ? parentId : null },
      raw: true
    })
  }
  return { getRecordScope, getAuthorizedRecordFile }
}
function getRecordScope(viewer, options) {
  return createRecordAccess(require('../models')).getRecordScope(viewer, options)
}
function getAuthorizedRecordFile(ids, viewer) {
  return createRecordAccess(require('../models')).getAuthorizedRecordFile(ids, viewer)
}
module.exports = { recordWhere, createRecordAccess, getRecordScope, getAuthorizedRecordFile }
