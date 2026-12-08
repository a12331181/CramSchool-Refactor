const { getTaipeiMonthRange, parseTaipeiDateTime, getTaipeiDate } = require('./date')
const dayShift = (day, n) => getTaipeiDate(new Date(parseTaipeiDateTime(day+'T12:00').getTime()+n*86400000))
function monthRange(day) {
  const r=getTaipeiMonthRange(day.slice(0,7))
  return {start:r.monthStart,end:r.nextMonthStart,length:Math.round((r.nextMonthStartAt-r.monthStartAt)/86400000)}
}
function monthGrid(day, sessions, showCancelled = false) {
  const r=monthRange(day), offset=(new Date(r.start+'T12:00Z').getUTCDay()+6)%7
  const cells=Array.from({length:Math.ceil((r.length+offset)/7)*7},(_,i)=>{
    const date=dayShift(r.start,i-offset), inMonth=date>=r.start&&date<r.end
    const start=parseTaipeiDateTime(date+'T00:00'),end=parseTaipeiDateTime(dayShift(date,1)+'T00:00')
    return {date,number:Number(date.slice(-2)),inMonth,rows:inMonth?sessions.filter(s=>(showCancelled||!s.cancelled)&&s.startAt<end&&s.endAt>start):[]}
  })
  return cells
}
function adjacentMonth(day, delta) {
  const d=new Date(day.slice(0,7)+'-01T12:00Z'); d.setUTCMonth(d.getUTCMonth()+delta);return d.toISOString().slice(0,10)
}
function scheduleUrl({date,mode,viewScope,filters={},showCancelled=false}) {
  return '/cramschool/timetable?' + new URLSearchParams({date,mode,viewScope,...filters,...(showCancelled&&{cancelled:1})})
}
module.exports={monthRange,monthGrid,adjacentMonth,scheduleUrl}
