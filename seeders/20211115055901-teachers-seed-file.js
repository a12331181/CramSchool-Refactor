'use strict';
const { faker } = require('@faker-js/faker')
const { withEmptySeedTable, refuseSeedUndo, SEED_EMAILS } = require('../utils/seedSafety')

function randomSex() {
  const sexList = [
    '男', '女',
  ]
  let randomNumber = Math.floor(Math.random() * 2)
  return sexList[randomNumber]
}

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await withEmptySeedTable(queryInterface, 'Teachers', async transaction => {
      const users = await queryInterface.sequelize.query('SELECT id, email, isAdmin FROM Users FOR UPDATE', { type: 'SELECT', transaction })
      const seedUsers = SEED_EMAILS.map(email => users.find(user => user.email === email))
      if (users.length !== SEED_EMAILS.length || seedUsers.some((user, index) => !user || Boolean(user.isAdmin) !== (index === 0))) {
        throw Error('Teacher seeder requires exactly the three disposable seed users.')
      }
      await queryInterface.bulkInsert('Teachers', [{
          name: faker.person.fullName(),
          sex: randomSex(),
          birth: '2011-11-11',
          phone: faker.phone.number(),
          address: faker.location.streetAddress(),
          education: '大學',
          school: faker.person.fullName() + ' School',
          createdAt: new Date(),
          updatedAt: new Date(),
          image: `https://loremflickr.com/240/320/teacher/?random=${Math.random() * 100}`,
          status: 1,
          UserId: seedUsers[0].id
        }, {
          name: faker.person.fullName(),
          sex: randomSex(),
          birth: '2011-11-11',
          phone: faker.phone.number(),
          address: faker.location.streetAddress(),
          education: '大學',
          school: faker.person.fullName() + ' School',
          createdAt: new Date(),
          updatedAt: new Date(),
          image: `https://loremflickr.com/240/320/teacher/?random=${Math.random() * 100}`,
          status: 1,
          UserId: seedUsers[1].id
        }, {
          name: faker.person.fullName(),
          sex: randomSex(),
          birth: '2011-11-11',
          phone: faker.phone.number(),
          address: faker.location.streetAddress(),
          education: '大學',
          school: faker.person.fullName() + ' School',
          createdAt: new Date(),
          updatedAt: new Date(),
          image: `https://loremflickr.com/240/320/teacher/?random=${Math.random() * 100}`,
          status: 1,
          UserId: seedUsers[2].id
        }], { transaction })
    })
  },

  down: refuseSeedUndo
};
