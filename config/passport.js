const passport = require('passport')
const LocalStrategy = require('passport-local')
const bcrypt = require('bcryptjs')
const { User } = require('../models')
const { isEnabled, sessionIdentity, validSessionIdentity, matchesSessionIdentity } = require('../utils/accountLifecycle')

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
      user = await User.findOne({ attributes: ['id', 'password', 'isActive', 'sessionVersion'], where: { email: username } })
      isValid = isEnabled(user) && typeof password === 'string' && Buffer.byteLength(password, 'utf8') <= 72 && await bcrypt.compare(password, user.password)
    } catch (error) {
      return done(error)
    }

    if (!isValid) {
      req.flash('error_messages', '帳號或密碼輸入錯誤。')
      return done(null, false)
    }
    return done(null, user)
  }
))

passport.serializeUser((user, done) => {
  const identity = sessionIdentity(user)
  if (!identity) return done(Error('Invalid session identity'))
  done(null, identity)
})
passport.deserializeUser(async (identity, done) => {
  if (!validSessionIdentity(identity)) return done(null, false)
  let user
  try {
    user = await User.findByPk(identity.id, { attributes: ['id', 'name', 'isAdmin', 'isActive', 'sessionVersion'], raw: true })
  } catch (error) {
    return done(error)
  }

  return done(null, matchesSessionIdentity(user, identity) ? user : false)
})

module.exports = passport
