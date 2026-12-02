const { isEnabled, isEffectiveAdmin } = require('../utils/accountLifecycle')
const { formatTaipeiDateTime } = require('../utils/date')
// 依業務狀態即時計算，不以日期重設；只有可查閱的場次會出現在清單。
function createSchoolPendingService({ sequelize, Teacher, TuitionBill }, now = () => new Date()) {
  async function summary(viewer) {
    if (!isEnabled(viewer)) return null
    const admin=isEffectiveAdmin(viewer)
    const teachers=admin?[]:await Teacher.findAll({where:{UserId:viewer.id},attributes:['id'],raw:true,limit:2})
    if(!admin&&teachers.length!==1)return null
    const replacements={now:now(),...(!admin&&{teacherId:teachers[0].id})}
    const visible=admin?'':' AND c.TeacherId=:teacherId'
    const base=`FROM Calendars c INNER JOIN Courses co ON co.id=c.CourseId WHERE co.isActive=1 AND c.startAt<c.endAt AND c.endAt<=:now${visible}`
    const query=async(sql, params=replacements)=>(await sequelize.query(sql,{replacements:params}))[0]
    const ended=`${base} AND c.status='scheduled'`
    const diaries=`${base} AND c.status IN ('scheduled','completed') AND NOT EXISTS (SELECT 1 FROM Diaries d WHERE d.CalendarId=c.id AND d.deletedAt IS NULL)`
    const fields='c.id,c.CourseId,c.startAt,c.endAt,co.name AS courseName'
    const [uncompleted,withoutDiary,sessionRows,diaryRows]=await Promise.all([
      query(`SELECT COUNT(*) AS total ${ended}`),query(`SELECT COUNT(*) AS total ${diaries}`),
      query(`SELECT ${fields} ${ended} ORDER BY c.endAt,c.id LIMIT 10`),query(`SELECT ${fields} ${diaries} ORDER BY c.endAt,c.id LIMIT 10`)
    ])
    const decorate=r=>({...r,time:formatTaipeiDateTime(r.startAt),roster:`/cramschool/attend/courses/${r.CourseId}/calendar/${r.id}/students`,diary:`/cramschool/courses/${r.CourseId}/diaries`})
    const result={admin,uncompleted:Number(uncompleted[0].total),withoutDiary:Number(withoutDiary[0].total),sessions:sessionRows.map(decorate),diaries:diaryRows.map(decorate)}
    if(admin){
      // 待決定與尚未完成的補課分開；核准延後折抵不是未審核。
      const [absence,makeup,drafts]=await Promise.all([
        query(`SELECT COUNT(*) AS total FROM Attends a JOIN Calendars c ON c.id=a.CalendarId WHERE c.status='completed' AND COALESCE(c.sessionKind,'regular')='regular' AND a.status IN ('excused','absent') AND NOT EXISTS (SELECT 1 FROM MakeupLessons m WHERE m.AttendId=a.id) AND NOT EXISTS (SELECT 1 FROM TuitionBillItems i WHERE i.ActiveLeaveAttendId=a.id) AND NOT EXISTS (SELECT 1 FROM TuitionLeaveReviews r WHERE r.AttendId=a.id AND r.id=(SELECT MAX(r2.id) FROM TuitionLeaveReviews r2 WHERE r2.AttendId=a.id) AND r.decision='approved' AND r.attendVersion=a.version)`,{}),
        query(`SELECT COUNT(*) AS total FROM MakeupLessons WHERE state IN ('pending','scheduled')`,{}),
        TuitionBill.count({where:{status:'draft'}})
      ])
      Object.assign(result,{absenceDecisions:Number(absence[0].total),makeupPending:Number(makeup[0].total),draftBills:drafts})
    }
    return result
  }
  return {summary}
}
const schoolPendingService=()=>createSchoolPendingService(require('../models'))
module.exports={createSchoolPendingService,schoolPendingService}
