// CLI 只公開目前環境的設定；--env 與 NODE_ENV 不一致時不提供其他環境的連線。
const { getEnvironment, getDatabaseConfig } = require('./runtime')
module.exports = { [getEnvironment()]: getDatabaseConfig() }
