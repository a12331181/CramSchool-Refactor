module.exports = Object.freeze({
  invitationUnavailable: '這個教師邀請無法使用，請向管理員索取新的註冊連結。',
  signUpErrors: {
    INVALID_INPUT: '請完整填寫姓名、暱稱、信箱與密碼，文字欄位限 255 字以內。',
    INVALID_EMAIL: 'Email 格式不正確，例如 name@example.com。',
    INVALID_PHONE: '手機必須是 09 開頭的十位數字，例如 0912345678。',
    PASSWORD_TOO_LONG: '密碼過長，請縮短後再試。',
    WEAK_PASSWORD: '請使用至少12個字元、最多72 bytes的非常見密碼，不含控制字元及首尾空白。',
    EMAIL_EXISTS: '信箱重複！'
  },
  signUpInvalidInvitationEmail: '請使用管理員邀請的信箱。',
  signUpMessagePassword: '兩次密碼輸入不同！',
  signUpUnavailable: '目前無法註冊。',
  signUpSavedAccount: '成功註冊帳號！帳號編號：',
  signInSaved: '成功登入！',
  logoutSaved: '登出成功！',
  updateUserProfileSavedProfile: '已更新個人資料',
  updateUserProfileNotFoundTeacherProfile: '找不到教師資料，未更新個人資料'
})
