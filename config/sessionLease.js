const { SessionLease, sequelize, Sequelize } = require('../models')
const { createSessionLeaseService } = require('../services/sessionLeaseService')

module.exports = createSessionLeaseService({ SessionLease, sequelize, Transaction: Sequelize.Transaction })
