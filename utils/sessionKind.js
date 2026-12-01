// 獨立補課以既有原課程作為導覽及關課錨點，不是正式選課或計費場次。
const REGULAR = 'regular'
const STANDALONE_MAKEUP = 'standalone_makeup'
const isStandaloneMakeup = row => row?.sessionKind === STANDALONE_MAKEUP
const sessionContent = row => isStandaloneMakeup(row) ? `獨立免費補課 · ${row.content || ''}` : row.content
module.exports = { REGULAR, STANDALONE_MAKEUP, isStandaloneMakeup, sessionContent }
