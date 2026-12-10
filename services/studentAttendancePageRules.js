// Calendar eligibility is evaluated after reading a complete calendar and its
// attendance records. Never LIMIT individual joined Attend rows before that check.
const {formatTaipeiDateTime}=require('../utils/date')
const summaryLabels=[['出席','present'],['請假','excused'],['曠課','absent'],['待點名','unmarked'],['授課中','in_progress'],['尚未開始','not_started'],['待核對','review']]
const displayTime=row=>formatTaipeiDateTime(row.startAt)||(row.legacyDate?`${row.legacyDate}（時間待核對）`:'時間待核對')
const compare=(a,b)=>b.time.localeCompare(a.time)||b.calendarId-a.calendarId
function createAttendancePage({offset=0,limit=20,month='',courseId,includeRows=false,indexTimes=false}={}) {
  let pendingCount=0,count=0,rows=[]
  const totals=new Map(summaryLabels.map(([,status])=>[status,0]))
  const times=new Map()
  const matches=row=>(!month||row.time.startsWith(month))&&(!courseId||row.courseId===courseId)
  return {
    add(batch) {
      const candidates=[]
      for (const record of batch) {
        if(!record.isCancelled&&record.status==='unmarked') pendingCount++
        if(!includeRows) continue
        const row={...record,time:displayTime(record)}
        if(!matches(row))continue
        count++
        if(!row.isCancelled&&totals.has(row.status))totals.set(row.status,totals.get(row.status)+1)
        if(indexTimes)times.set(row.time,(times.get(row.time)||0)+1)
        else candidates.push(row)
      }
      if(candidates.length) rows=rows.concat(candidates).sort(compare).slice(0,offset+limit)
    },
    // Deep pages need only a compact count per displayed minute/legacy date,
    // not every preceding record. Second scan MUST be in calendar ID DESC order
    // and use the same eligibility and transaction snapshot as the first scan.
    selectPage(){
      if(!indexTimes)throw new Error('Attendance time index not enabled')
      const ranges=new Map(), selected=[]
      let skip=offset, remaining=limit
      for(const [time,total] of [...times].sort(([a],[b])=>b.localeCompare(a))){
        if(skip>=total){skip-=total;continue}
        const take=Math.min(remaining,total-skip)
        if(take>0)ranges.set(time,{skip,take})
        remaining-=take;skip=0
        if(!remaining)break
      }
      times.clear()
      let previousId=Infinity
      return {
        add(batch){
          for(const record of batch){
            if(record.calendarId>=previousId)throw new Error('Invalid attendance selection order')
            previousId=record.calendarId
            const row={...record,time:displayTime(record)}
            if(!matches(row))continue
            const range=ranges.get(row.time)
            if(!range)continue
            if(range.skip){range.skip--;continue}
            selected.push(row)
            if(!--range.take)ranges.delete(row.time)
          }
        },
        done:()=>ranges.size===0,
        rows(){if(ranges.size)throw new Error('Attendance page changed during snapshot read');return selected.sort(compare)}
      }
    },
    result(){return {pendingCount,count,rows:rows.slice(offset,offset+limit),attendanceSummary:summaryLabels.map(([label,status])=>({label,count:totals.get(status)}))}}
  }
}
module.exports={createAttendancePage,displayTime}
