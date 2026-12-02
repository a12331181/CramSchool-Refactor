const {groupSummary,summarize,attendanceAlerts}=require('../services/studentAttendanceAnalysisRules')
const fields=['expected','known','absent','present','excused','unexcused','makeup','closed','review','unknown','absenceRate','presentRate','excusedRate','unexcusedRate','learningRate','compensationRate','completenessRate']
function cell(v){let s=v==null?'':String(v);if(typeof v==='string'&&/^[\s\u0000-\u001f]*[=+\-@]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
function attendanceCsv(data,filters={}){
 const lines=[['月份',data.month,'起日',data.periodStart,'迄日',data.periodEnd,'學生ID',filters.studentId,'班級ID',filters.courseId,'缺課率門檻',filters.threshold,'最低堂數',filters.minimum,'連續曠課門檻',filters.streak],['統計範圍','名稱','應統計','已確認','缺課','出席','請假','曠課','補課完成','補償結案','待核對','資格未知','缺課率(%)','出席率(%)','請假率(%)','曠課率(%)','學習完成率(%)','補償結案率(%)','統計完整率(%)']]
 const add=(label,name,s)=>lines.push([label,name,...fields.map(k=>s[k]==null?'':k.endsWith('Rate')?Number(s[k].toFixed(1)):s[k])])
 add('查詢合計','',summarize(data.rows));for(const [f,n,label] of [['courseId','courseName','班級'],['studentId','studentName','學生']])for(const s of groupSummary(data.rows,f,n))add(label,s.name,s)
 for(const s of data.trend||[])add('月份',s.name,s)
 lines.push([],['日期','學生ID','學生','班級ID','班級','課堂ID','原始點名ID','原始點名','統計狀態','資格明確','補課狀態','補償證據待核對','補課完成','已出帳折抵','補償結案'])
 for(const r of data.rows)lines.push([r.day,r.studentId,r.studentName,r.courseId,r.courseName,r.calendarId,r.attendId,r.originalStatus,r.status,r.eligible?1:0,r.makeupState,r.compensationReview?1:0,r.makeupComplete?1:0,r.issuedCredit?1:0,r.closed?1:0])
 lines.push([],['學生','班級','缺課率達門檻','最近連續曠課堂數']);for(const a of data.alerts||attendanceAlerts(data.rows))lines.push([a.studentName,a.courseName,a.high?1:0,a.maxStreak])
 lines.push([],['原缺課ID','補課場次ID','補課嘗試ID','執行時間','執行狀態','點名狀態','有效補足']);for(const r of data.rows)for(const a of r.attempts||[])lines.push([r.attendId,a.calendarId,a.id,a.time,a.state,a.status,a.confirmed?1:0])
 return '\uFEFF'+lines.map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n'
}
module.exports={attendanceCsv,cell}
