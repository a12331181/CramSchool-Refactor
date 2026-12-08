const fields=['known','absent','absenceRate','present','excused','unexcused','review','unknown','pendingMark','overdueMark','awaitingCompletion','learningRate','compensationRate','completenessRate']
function cell(v){let s=v==null?'':String(v);if(typeof v==='string'&&/^[\s\u0000-\u001f]*[=+\-@]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
function attendanceCsv(data,filters={}){
 const tab=filters.tab==='course'?'course':'student', groups=tab==='course'?data.courseTotals:data.studentTotals
 const lines=[['月份',data.month,'起日',data.periodStart,'迄日',data.periodEnd,'學生ID',filters.studentId,'班級ID',filters.courseId,'缺課率門檻',filters.threshold,'最低堂數',filters.minimum,'連續曠課門檻',filters.streak,'僅顯示需關注',filters.riskOnly?'是':'否'],['統計範圍','ID','名稱','有效堂數','缺課堂數','缺課率(%)','出席','請假','曠課','資料待核對','資格不明','待點名','逾期待點名(待點名子集)','已點名待關課','學習完成率(%)','補償結案率(%)','統計完整率(%)','需關注']]
 const add=(label,id,name,s)=>lines.push([label,id,name,...fields.map(k=>s[k]==null?'':k.endsWith('Rate')?Number(s[k].toFixed(1)):s[k]),s.risk==null?'':s.risk?'是':'否'])
 add('查詢合計','','',data.totals)
 for(const s of groups.filter(s=>!filters.riskOnly||s.risk))add(tab==='course'?'班級':'學生',s.id,s.name,s)
 for(const s of data.trend||[])add('月份','',s.name,s)
 return '\uFEFF'+lines.map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n'
}
module.exports={attendanceCsv,cell}
