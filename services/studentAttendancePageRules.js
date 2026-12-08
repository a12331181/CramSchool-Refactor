// Calendar eligibility is evaluated after reading a complete calendar and its
// attendance records. Never LIMIT individual joined Attend rows before that check.
const {formatTaipeiDateTime}=require('../utils/date')
const summaryLabels=[['出席','present'],['請假','excused'],['曠課','absent'],['待點名','unmarked'],['授課中','in_progress'],['尚未開始','not_started'],['待核對','review']]
const displayTime=row=>formatTaipeiDateTime(row.startAt)||(row.legacyDate?`${row.legacyDate}（時間待核對）`:'時間待核對')
const compare=(a,b)=>b.time.localeCompare(a.time)||b.calendarId-a.calendarId
function createAttendancePage({offset=0,limit=20,month='',courseId,includeRows=false}={}) {
  let pendingCount=0,count=0,rows=[]
  const totals=new Map(summaryLabels.map(([,status])=>[status,0]))
  return {
    add(batch) {
      const candidates=[]
      for (const record of batch) {
        if(!record.isCancelled&&record.status==='unmarked') pendingCount++
        if(!includeRows) continue
        const row={...record,time:displayTime(record)}
        if((month&&!row.time.startsWith(month))||(courseId&&row.courseId!==courseId))continue
        count++
        if(!row.isCancelled&&totals.has(row.status))totals.set(row.status,totals.get(row.status)+1)
        candidates.push(row)
      }
      // Retain only the prefix needed for the requested page. A distant page still
      // requires a longer prefix; cursor-based user navigation can improve this later.
      if(candidates.length) rows=rows.concat(candidates).sort(compare).slice(0,offset+limit)
    },
    result(){return {pendingCount,count,rows:rows.slice(offset,offset+limit),attendanceSummary:summaryLabels.map(([label,status])=>({label,count:totals.get(status)}))}}
  }
}
module.exports={createAttendancePage,displayTime}
