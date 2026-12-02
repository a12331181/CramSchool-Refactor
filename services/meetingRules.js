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
module.exports = { participantIds, validMeeting, validReferences }
