const passport = require('passport')
const LocalStrategy = require('passport-local')
const bcrypt = require('bcryptjs')
const { randomBytes } = require('node:crypto')
const { normalizeLoginEmail } = require('../utils/attemptLimiter')
const { checkLoginAccount, securityEvent } = require('../middlewares/authAttempts')
// 不存在、停用帳號也執行同等成本的 bcrypt 比對，減少帳號枚舉的時間差。
const dummyHash = bcrypt.hashSync(randomBytes(32).toString('hex'), 10)
const { User } = require('../models')
const { isEnabled, matchesSessionIdentity } = require('../utils/accountLifecycle')
const { validLeaseIdentity } = require('../utils/sessionLeasePolicy')
const sessionLeases = require('./sessionLease')

passport.use(new LocalStrategy(
  {
    usernameField: 'email',
    passwordField: 'password',
    passReqToCallback: true
  },
  async (req, username, password, done) => {
    let user
    let isValid
    try {
      const email = normalizeLoginEmail(username)
      user = email ? await User.findOne({ attributes: ['id', 'password', 'isActive', 'sessionVersion'], where: { email } }) : null
      const limited = checkLoginAccount(req, user, email)
      if (limited) return done(limited)
      const validPassword = typeof password === 'string' && Buffer.byteLength(password, 'utf8') <= 72
      const enabled = isEnabled(user)
      const matches = await bcrypt.compare(validPassword ? password : '', enabled && typeof user.password === 'string' ? user.password : dummyHash)
      isValid = validPassword && enabled && matches
    } catch (error) {
      return done(error)
    }

    if (!isValid) {
      securityEvent('auth_login_failed', 'login')
      req.flash('error_messages', '帳號或密碼輸入錯誤。')
      return done(null, false)
    }
    return done(null, user)
  }
))

passport.serializeUser(async (user, done) => {
  try {
    return done(null, await sessionLeases.create(user))
  } catch (error) {
    return done(error)
  }
})
passport.deserializeUser(async (identity, done) => {
  if (!validLeaseIdentity(identity)) return done(null, false)
  let user
  try {
    user = await User.findByPk(identity.id, { attributes: ['id', 'name', 'isAdmin', 'isActive', 'sessionVersion'], raw: true })
    if (!matchesSessionIdentity(user, identity) || !await sessionLeases.touch(identity)) return done(null, false)
  } catch (error) {
    return done(error)
  }
  return done(null, user)
})

module.exports = passport
