function validateBootstrapPassword(password) {
  if (typeof password !== 'string' || [...password].length < 12 || Buffer.byteLength(password, 'utf8') > 72 ||
      /[\u0000-\u001f\u007f]/.test(password) || password.trim() !== password ||
      /^(.)\1+$/u.test(password) || /^(?:password|admin|qwerty|123456|111111)/i.test(password)) {
    throw new Error('INVALID_BOOTSTRAP_PASSWORD')
  }
  return password
}

function validateAdminIdentity({ name, email }) {
  const normalizedName = typeof name === 'string' ? name.trim() : ''
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : ''
  // CLI 採保守的 ASCII email 格式；不接受控制字元或不完整網域。
  const emailPattern = /^[a-z0-9!#$%&'*+\/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+\/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i
  if (!normalizedName || normalizedName.length > 255 || /[\u0000-\u001f\u007f]/.test(normalizedName) ||
      normalizedEmail.length > 254 || normalizedEmail.split('@')[0].length > 64 || !emailPattern.test(normalizedEmail)) {
    throw new Error('INVALID_ADMIN_IDENTITY')
  }
  return { name: normalizedName, email: normalizedEmail }
}

module.exports = { validateBootstrapPassword, validateAdminIdentity }
