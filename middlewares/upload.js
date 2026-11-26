const multer = require('multer')
const { tempDir } = require('../config/runtime').getStorageConfig()
const { MAX_IMAGE_SIZE_MB } = require('../constants/imageUpload')

const upload = multer({
  dest: tempDir,
  limits: { fileSize: MAX_IMAGE_SIZE_MB * 1024 * 1024, files: 1 }
})

module.exports = upload
