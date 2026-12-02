// Public staff identifier is preferred. Account ID remains a stable fallback for legacy/admin accounts.
function accountLabel(account = {}) {
  const name = account.name || '未命名帳號'
  const number = account.userNo || (account.id == null ? '編號不明' : `帳號 #${account.id}`)
  return `${name}｜${number}`
}
module.exports = { accountLabel }
