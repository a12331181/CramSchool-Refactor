const { readPositiveId } = require('../utils/formNumbers')
const { isTaipeiDateKey } = require('../utils/date')
function participantIds(value = '') {
  if (typeof value !== 'string') return null
  const ids = value.trim() ? value.trim().split(/\s*,\s*/).map(readPositiveId) : []
  return ids.length <= 100 && ids.every(Number.isSafeInteger) && new Set(ids).size === ids.length ? ids.sort((a,b)=>a-b) : null
}
function validMeeting(values) {
  return isTaipeiDateKey(values.date) && typeof values.subject === 'string' && values.subject.trim().length > 0 && values.subject.length <= 40 &&
    typeof values.content === 'string' && values.content.trim().length > 0 && Buffer.byteLength(values.content) <= 60000
}
function validReferences(content, richText, attachments) {
  return !richText || [...content.matchAll(/\[\[圖片([1-3])\]\]/g)].every(m=>attachments[Number(m[1])-1]?.mime.startsWith('image/'))
}
// Old clients can still keep/replace all; new forms submit explicit removal IDs.
// Retained attachments always remain in database ID order, followed by new uploads.
function attachmentPlan(oldFiles, uploads, { creating = false, replace = false, removedAttachmentIds } = {}) {
  if (!Array.isArray(uploads)) return null
  let retired = []
  if (removedAttachmentIds !== undefined) {
    if (creating || replace || typeof removedAttachmentIds !== 'string') return null
    const removed = removedAttachmentIds === '' ? [] : removedAttachmentIds.split(',').map(readPositiveId)
    if (!removed.every(Number.isSafeInteger) || new Set(removed).size !== removed.length || removed.some(id => !oldFiles.some(file => file.id === id))) return null
    retired = oldFiles.filter(file => removed.includes(file.id))
  } else if (replace && !creating) retired = oldFiles
  else if (!creating && uploads.length) return null
  const retained = oldFiles.filter(file => !retired.includes(file))
  const active = [...retained, ...uploads]
  return active.length <= 3 ? { retired, active } : null
}
module.exports = { participantIds, validMeeting, validReferences, attachmentPlan }
