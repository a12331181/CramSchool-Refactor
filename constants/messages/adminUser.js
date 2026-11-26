module.exports = Object.freeze({
  toggleUserAdminErrors: {
    LAST_ADMIN: '至少要保留一位管理員。請先指定另一位管理員，再變更這個帳號。',
    USER_NOT_FOUND: '找不到使用者',
    ACCOUNT_DISABLED: '請先確認並啟用帳號，再設定管理員。',
    TEACHER_LEFT: '教師仍為離職狀態，請先確認人事狀態。',
    REASON_REQUIRED: '請填寫變更原因（最多255字）。'
  },
  createTeacherInvitationInvalidInvitation: '邀請表單已失效，請重新開啟使用者管理。',
  createTeacherInvitationUnchangedEmailAccount: '這個信箱已有帳號。',
  createTeacherInvitationInvalidEmailTeacher: '請輸入有效的教師信箱。',
  toggleUserAdminInvalidAccount: '帳號 ID 必須是正整數',
  toggleUserAdminInvalid: '請重新載入使用者列表，再選擇要設定的權限。',
  toggleUserAdminSaved: '使用者權限已更新'
})
