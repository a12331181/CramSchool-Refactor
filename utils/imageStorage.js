const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const { uploadDir } = require('../config/runtime').getStorageConfig()
const { MAX_IMAGE_SIZE_MB } = require('../constants/imageUpload')
const { imageExtension } = require('./imageStructure')

class UnsupportedImageError extends Error {}

async function readValidatedImage(sourcePath) {
  const file = await fs.open(sourcePath,'r')
  try {
    const stat = await file.stat()
    const {size} = stat
    const max = MAX_IMAGE_SIZE_MB * 1024 * 1024
    if (!stat.isFile() || !size || size > max) throw new UnsupportedImageError('Invalid image size')
    const bytes = Buffer.alloc(size)
    let offset=0
    while(offset<size){
      const {bytesRead}=await file.read(bytes,offset,size-offset,offset)
      if(!bytesRead)throw new UnsupportedImageError('Incomplete image')
      offset+=bytesRead
    }
    if ((await file.stat()).size!==size) throw new UnsupportedImageError('Image changed during validation')
    const extension=imageExtension(bytes)
    if(!extension)throw new UnsupportedImageError('Invalid image structure or dimensions')
    return {bytes,extension}
  } finally { await file.close() }
}

async function tryRemoveFile(filePath) {
  try {
    await fs.unlink(filePath)
    return true
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('清理檔案失敗：', filePath, error)
    }

    return false
  }
}

async function saveImage({ sourcePath }) {
  const {bytes,extension} = await readValidatedImage(sourcePath)
  const filename = randomUUID() + extension
  const destination = path.join(uploadDir, filename)

  await fs.mkdir(uploadDir, {
    recursive: true
  })

  try {
    await fs.writeFile(destination, bytes, {flag:'wx'})
  } catch (error) {
    if (error.code !== 'EEXIST') await tryRemoveFile(destination)
    throw error
  }

  return {
    filename,
    url: '/upload/' + filename
  }
}

async function discardImage(filename) {
  if (filename !== path.basename(filename)) {
    throw new Error('圖片檔名不正確')
  }

  return tryRemoveFile(
    path.join(uploadDir, filename)
  )
}

async function discardTempFile(tempPath) {
  return tryRemoveFile(tempPath)
}

module.exports = {
  UnsupportedImageError,
  saveImage,
  discardImage,
  discardTempFile
}
