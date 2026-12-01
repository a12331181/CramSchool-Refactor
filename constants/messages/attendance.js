const common = require('./common')

module.exports = Object.freeze({
  recordAttendanceErrors: {
    ATTEND_ALREADY_EXISTS: '已有不同的點名結果，請重新載入並使用稽核更正。',
    INVALID_INPUT: common.INVALID_INPUT,
    CALENDAR_UNAVAILABLE: '找不到可登記的課堂、授課資格已變更或不在點名時間內。',
    CORRECTION_REASON_REQUIRED: '逾時代點名必須填寫補登原因。',
    CALENDAR_CHANGED: '上課時間已變更，請核對後再登記。',
    ROSTER_REQUIRES_REVIEW: '本堂正式與補課資格重疊或待核對，不能以一般點名取代補課紀錄。',
    ENROLLMENT_UNCONFIRMED: '學生在本堂開始時的選課期間無法確認，請先核對。',
    INVALID_STATUS: common.INVALID_STATUS,
    INVALID_REASON: common.INVALID_REASON,
    REASON_REQUIRED: common.REASON_REQUIRED
  },
  updateAttendanceErrors: {
    INVALID_INPUT: common.INVALID_INPUT,
    INVALID_STATUS: common.INVALID_STATUS,
    INVALID_REASON: common.INVALID_REASON,
    REASON_REQUIRED: common.REASON_REQUIRED,
    CORRECTION_REASON_REQUIRED: '請填寫 255 字以內的更正原因。',
    CALENDAR_UNAVAILABLE: '這堂課目前無法更正，請確認授課資格及點名時間。',
    CALENDAR_CHANGED: '上課時間已變更，請重新核對。',
    ATTEND_NOT_FOUND: '找不到這筆點名紀錄。',
    COMPENSATION_RESERVED: '已有補課安排、核准或列帳折抵，須先依業務流程解除或核對補償，再更正點名。',
    ATTEND_REQUIRES_REVIEW: '這筆舊紀錄需要先核對。',
    VERSION_CONFLICT: '其他分頁已修改這筆點名，請核對重新載入的結果。',
    ROSTER_REQUIRES_REVIEW: '本堂正式與補課資格重疊或待核對，不能以一般點名取代補課紀錄。',
    ENROLLMENT_UNCONFIRMED: '選課期間無法確認，請先核對。'
  },
  getAttendanceHomePageInvalidPage: common.INVALID_PAGE,
  getCourseAttendanceSessionsPageInvalidCourse: common.INVALID_COURSE,
  getCourseAttendanceSessionsPageInvalidPage: common.INVALID_PAGE,
  getCourseAttendanceSessionsPageInvalidMonth: '月份格式必須為 YYYY-MM。',
  getCourseAttendanceSessionsPageInvalidSessionStatus: '請選擇有效的課堂狀態。',
  getCourseAttendanceSessionsPageNotFoundCourse: '找不到可查看的課程。',
  getAttendanceRosterPageInvalidCourseSession: common.INVALID_COURSE_SESSION,
  getAttendanceRosterPageNotFoundSession: '找不到可查看的課堂',
  recordAttendanceInvalidStudentCourseSession: '課程、課堂、學生或時間格式不正確',
  recordAttendanceSavedAttendance: '已儲存點名。',
  recordAttendanceUnchangedRecordAttendance: '已有點名紀錄，本次未修改。',
  recordAttendanceUnavailable: '目前無法登記。',
  updateAttendanceInvalidStudentCourseSession: '課程、課堂、學生或點名版本格式不正確',
  updateAttendanceSavedRecordAttendance: '已更正點名並保存操作紀錄。',
  updateAttendanceUnchanged: '內容相同，沒有變更。',
  updateAttendanceUnavailable: '目前無法更正。',
  getAttendanceHistoryPageInvalidStudentCourseSession: '課程、課堂與學生 ID 必須是正整數',
  getAttendanceHistoryPageNotFoundRecordAttendance: '找不到可查看的點名紀錄'
})
