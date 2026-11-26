const bcrypt = require('bcryptjs')
const { User, PasswordResetToken, AuditLog, sequelize, Sequelize } = require('../models')
const { createPasswordResetService } = require('../services/passwordResetService')

module.exports = createPasswordResetService({ User, PasswordResetToken, AuditLog, sequelize,
  Transaction: Sequelize.Transaction, hashPassword: password => bcrypt.hash(password, 10) })
