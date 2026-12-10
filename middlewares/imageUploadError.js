const { sendPageError } = require('../utils/pageError')
const { MulterError } = require('multer')
const { MAX_IMAGE_SIZE_MB } = require('../constants/imageUpload')
const { UnsupportedImageError, ImageProcessingBusyError } = require('../utils/imageStorage')

function handleImageUploadError(error, req, res, next) {
  if (res.headersSent) return next(error)
  if (error instanceof ImageProcessingBusyError) {
    return sendPageError(res.type('text'), 503, '照片處理忙碌，請稍後重新提交。')
  }
  if (error instanceof UnsupportedImageError) {
    return sendPageError(res.type('text'), 400, '請上傳完整的 JPG、PNG、靜態 GIF 或 WebP 圖片（不支援動畫），檔案不得超過 10 MB，單邊不得超過 8192 像素，總像素不得超過 2500 萬。')
  }
  if (error instanceof MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return sendPageError(res.type('text'), 413, `圖片不可超過 ${MAX_IMAGE_SIZE_MB} MB。`)
    }
    return sendPageError(res.type('text'), 400, '每次只能上傳一張圖片，且表單欄位及大小不得超過限制。')
  }
  return next(error)
}

module.exports = handleImageUploadError
