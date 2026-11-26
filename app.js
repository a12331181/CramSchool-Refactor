const { getAppConfig } = require('./config/runtime')
const { IDLE_MS } = require('./utils/sessionLeasePolicy')
const runtime = getAppConfig()
const express = require('express')
const { engine } = require('express-handlebars')
const flash = require('connect-flash')
const session = require('express-session')
const SequelizeStore = require('connect-session-sequelize')(session.Store)
const { sequelize } = require('./models')
const { protectForms } = require('./middlewares/formSecurity')
const passport = require('./config/passport')
const methodOverride = require('method-override')
const fs = require('node:fs')
const path = require('node:path')
const { IMAGE_ACCEPT } = require('./constants/imageUpload')
const handleImageUploadError = require('./middlewares/imageUploadError')
const { authenticated } = require('./middlewares/auth')
const { sendPageError, wantsHtmlPage } = require('./utils/pageError')
const { requestContext } = require('./utils/requestContext')
const { applicationError } = require('./middlewares/applicationError')
const { securityHeaders, noStore, validateMethodOverride } = require('./middlewares/httpSecurity')
const { uploadDir } = runtime
const app = express()
app.disable('x-powered-by')
app.use(requestContext)
app.use(securityHeaders({ production: runtime.secureCookie }))
app.locals.maxMoneyAmount = require('./constants/money').MAX_MONEY_AMOUNT
app.locals.imageAccept = IMAGE_ACCEPT
app.use('/assets/workspace', express.static(path.join(__dirname, 'public', 'workspace')))
app.use(noStore)
const port = 3000

// setup handlebars
app.engine('handlebars', engine({
  defaultLayout: 'workspace',
  helpers: require('./config/handlebars-helpers')
})) 
app.set('view engine', 'handlebars')
// setup bodyParser
app.use(express.urlencoded({ extended: true }))
// setup session and flash
if (runtime.trustProxy === 1) app.set('trust proxy', 1)
const sessionStore = new SequelizeStore({ db: sequelize, tableName: 'SchoolSessions', expiration: IDLE_MS })
app.use(session({
  store: sessionStore, secret: runtime.sessionSecret, resave: false, saveUninitialized: false, rolling: true,
  cookie: { httpOnly: true, sameSite: 'lax', secure: runtime.secureCookie, maxAge: IDLE_MS }
}))
// setup passport
app.use(passport.initialize())
app.use(passport.session())
// setup flash
app.use(flash())
app.use(validateMethodOverride)
app.use(methodOverride('_method', { methods: ['POST'] }))

fs.mkdirSync(uploadDir, { recursive: true })
app.use('/upload', authenticated, express.static(uploadDir, {
  setHeaders(res) {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', 'sandbox')
  }
}))

app.use((req, res, next) => {
  res.locals.success_messages = req.flash('success_messages')
  res.locals.error_messages = req.flash('error_messages')
  res.locals.user = req.user 
  next()
})

app.use(protectForms)
require('./routes')(app, passport)
app.use(handleImageUploadError)
app.use((req, res, next) => {
  if (wantsHtmlPage(req)) return sendPageError(res, 404, '找不到這個頁面。')
  return res.status(404).type('text/plain').send('找不到這個頁面。')
})
app.use(applicationError)

if (require.main === module) {
  app.listen(port, () => {
    console.log(`Example app listening on port ${port}!`)
  })
}

module.exports = app
