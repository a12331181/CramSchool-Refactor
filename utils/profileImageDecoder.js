// Shared student/teacher photo normalization. Never persist original uploaded bytes.
const { imageExtension, MAX_PIXELS, MAX_SIDE } = require('./imageStructure')
const OUTPUT_SIDE = 1024
const QUALITY = 85
const formatByExtension = Object.freeze({'.jpg':'jpeg','.png':'png','.gif':'gif','.webp':'webp'})
class UnsupportedImageError extends Error {}
class ImageProcessingBusyError extends Error {}
let decoder
function getDecoder() {
  if (!decoder) {
    // Loading failures are operational failures, not invalid user images.
    const sharp = require('sharp')
    if (sharp.versions?.sharp !== '0.35.6') throw Error('Unexpected profile image decoder version')
    // Sharp is used only for profile photos in this application. Keep the native cache off.
    sharp.cache(false)
    sharp.concurrency(1)
    // Defense in depth: never permit SVG or HEIF through these loaders.
    sharp.block({operation:['VipsForeignLoadSvg','VipsForeignLoadHeif']})
    decoder = sharp
  }
  return decoder
}
const validDimensions = (width,height) => Number.isSafeInteger(width) && Number.isSafeInteger(height) && width>0 && height>0 && width<=MAX_SIDE && height<=MAX_SIDE && width*height<=MAX_PIXELS
async function normalizeProfileImage(bytes,extension) {
  // The caller has already checked the entire static container and upload byte limit.
  const format = formatByExtension[extension]
  if (!format || imageExtension(bytes)!==extension) throw new UnsupportedImageError('Unsupported static image')
  const sharp = getDecoder()
  const options = {failOn:'warning',limitInputPixels:MAX_PIXELS,limitInputChannels:4,pages:1}
  try {
    const metadata = await sharp(bytes,options).metadata()
    if (metadata.format!==format || !validDimensions(metadata.width,metadata.height) || (metadata.pages!==undefined && metadata.pages!==1)) throw new UnsupportedImageError('Invalid image metadata')
    // Decode every pixel before resizing. This prevents JPEG/WebP shrink-on-load
    // from serving as a substitute for full decoding of the uploaded raster.
    const {data,info} = await sharp(bytes,options).autoOrient().toColourspace('srgb').raw({depth:'uchar'}).timeout({seconds:15}).toBuffer({resolveWithObject:true})
    const {width,height,channels} = info
    if (!validDimensions(width,height) || ![3,4].includes(channels) || data.length!==width*height*channels) throw new UnsupportedImageError('Invalid decoded raster')
    // A new raw input carries no EXIF, ICC, XMP, GPS or other original metadata.
    const output = await sharp(data,{raw:{width,height,channels},limitInputPixels:MAX_PIXELS,failOn:'warning'}).resize({width:OUTPUT_SIDE,height:OUTPUT_SIDE,fit:'inside',withoutEnlargement:true}).webp({quality:QUALITY}).timeout({seconds:15}).toBuffer()
    if (imageExtension(output)!=='.webp') throw new UnsupportedImageError('Invalid normalized image')
    return output
  } catch (error) {
    if (error instanceof UnsupportedImageError) throw error
    throw new UnsupportedImageError('Image decoding or encoding failed',{cause:error})
  }
}
module.exports = {normalizeProfileImage,UnsupportedImageError,ImageProcessingBusyError}
