// Read-only compensation categories. Shared by SQL pagination and both pending summaries.
// Fixed Sequelize association aliases; never interpolate user input into SQL.
const categories=Object.freeze({unreviewed:'未決定補償',pending:'待安排',scheduled:'已安排',completed:'已完成補課',closed:'不補課／已結案',credit:'已有折抵',awaiting:'原課堂待關課',review:'資料待核對'})
const eligible=`\`Attend\`.status IN ('excused','absent')`
const regular=`COALESCE(\`Calendar\`.sessionKind,'regular')='regular' AND \`Calendar\`.startAt<\`Calendar\`.endAt`
const credit=`(EXISTS (SELECT 1 FROM TuitionBillItems i WHERE i.ActiveLeaveAttendId=\`Attend\`.id) OR EXISTS (SELECT 1 FROM TuitionLeaveReviews r WHERE r.AttendId=\`Attend\`.id AND r.id=(SELECT MAX(r2.id) FROM TuitionLeaveReviews r2 WHERE r2.AttendId=\`Attend\`.id) AND r.decision='approved' AND r.attendVersion=\`Attend\`.version))`
const population=`(${eligible} OR \`MakeupLesson\`.id IS NOT NULL)`
const categorySql=`CASE
 WHEN \`MakeupLesson\`.id IS NOT NULL AND (\`MakeupLesson\`.state IS NULL OR \`MakeupLesson\`.state NOT IN ('pending','scheduled','completed','closed')) THEN 'review'
 WHEN \`MakeupLesson\`.id IS NOT NULL AND \`MakeupLesson\`.state<>'closed' AND (${credit} OR NOT COALESCE((${regular} AND \`Calendar\`.status IN ('scheduled','completed') AND (${eligible}) AND (\`Attend\`.status='excused' OR \`MakeupLesson\`.unexcusedApproved=1)),0)) THEN 'review'
 WHEN ${credit} THEN 'credit'
 WHEN \`MakeupLesson\`.id IS NOT NULL THEN \`MakeupLesson\`.state
 WHEN ${regular} AND \`Calendar\`.status='completed' THEN 'unreviewed'
 WHEN ${regular} AND \`Calendar\`.status='scheduled' THEN 'awaiting'
 ELSE 'review' END`
async function readMakeupSummary(sequelize,studentId) {
  const [rows]=await sequelize.query(`SELECT ${categorySql} AS category, COUNT(*) AS total FROM Attends AS \`Attend\` JOIN Calendars AS \`Calendar\` ON \`Calendar\`.id=\`Attend\`.CalendarId LEFT JOIN MakeupLessons AS \`MakeupLesson\` ON \`MakeupLesson\`.AttendId=\`Attend\`.id WHERE ${population}${studentId===undefined?'':' AND \`Attend\`.StudentId=:studentId'} GROUP BY category`,{replacements:studentId===undefined?{}:{studentId}})
  const result=Object.fromEntries(Object.keys(categories).map(k=>[k,0]))
  for(const row of rows){if(!Object.hasOwn(result,row.category)||!Number.isSafeInteger(Number(row.total))||Number(row.total)<0)throw new Error('Invalid compensation summary');result[row.category]=Number(row.total)}
  return result
}
module.exports={categories,categorySql,population,readMakeupSummary}
