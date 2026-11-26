const bcrypt = require('bcryptjs')
const { getSeedPassword, withEmptySeedTable, refuseSeedUndo, SEED_EMAILS } = require('../utils/seedSafety')

module.exports = {
  up: async queryInterface => {
    const password = getSeedPassword()
    await withEmptySeedTable(queryInterface, 'Users', async transaction => {
      const now = new Date()
      const rows = await Promise.all(SEED_EMAILS.map(async (email, index) => ({
        email, password: await bcrypt.hash(password, 10), isAdmin: index === 0,
        name: ['admin', 'guest1', 'guest2'][index], createdAt: now, updatedAt: now
      })))
      await queryInterface.bulkInsert('Users', rows, { transaction })
    })
  },
  down: refuseSeedUndo
}
