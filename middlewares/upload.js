const multer = require('multer')
const { tempDir } = require('../config/runtime').getStorageConfig()
const { MAX_IMAGE_SIZE_MB } = require('../constants/imageUpload')

const upload = multer({
  dest: tempDir,
  limits: { fileSize: MAX_IMAGE_SIZE_MB * 1024 * 1024, files: 1, fields: 16, fieldSize: 4096, fieldNameSize: 100, parts: 18 }
})

module.exports = upload
