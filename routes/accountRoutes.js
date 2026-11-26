const { Router } = require('express')

const userController = require('../controllers/userController')

const { authenticated } = require('../middlewares/auth')
const { verifyForm } = require('../middlewares/formSecurity')
const { limitLoginIp, limitTokenIp } = require('../middlewares/authAttempts')
const upload = require('../middlewares/upload')

module.exports = passport => {
  const router = Router()

  router.get('/users/:userId', authenticated, userController.getUserProfilePage)
  router.get('/users/:userId/edit', authenticated, userController.getEditUserPage)
  router.put(
    '/users/:userId',
    authenticated,
    upload.single('image'),
    verifyForm,
    userController.updateUserProfile
  )
  router.get('/signup', userController.loadTeacherInvitation, userController.getSignUpPage)
  router.post('/signup', limitTokenIp, userController.loadTeacherInvitation, userController.signUp)
  router.get('/reset-password', userController.getPasswordResetPage)
  router.post('/reset-password', limitTokenIp, userController.resetPassword)
  router.get('/signin', userController.getSignInPage)
  router.post(
    '/signin',
    limitLoginIp,
    userController.revokePreviousLogin,
    passport.authenticate('local', { failureRedirect: '/signin', failureFlash: true }),
    userController.signIn
  )
  router.post('/logout', userController.logout)

  return router
}
