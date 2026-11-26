const passport = require('passport')
const LocalStrategy = require('passport-local')
const bcrypt = require('bcryptjs')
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
