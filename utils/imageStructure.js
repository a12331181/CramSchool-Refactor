// Bounded container validation, NOT a substitute for a full raster decoder.
// Keep malformed files out of permanent storage without adding an unpinned native dependency.
const MAX_SIDE = 8192
const MAX_PIXELS = 25_000_000
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')
const dimensions = (w,h) => Number.isInteger(w) && Number.isInteger(h) && w>0 && h>0 && w<=MAX_SIDE && h<=MAX_SIDE && w*h<=MAX_PIXELS
const ascii = (b,p,n) => b.toString('ascii',p,p+n)
const crcTable = Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0})
function crc32(b,start,end) {let c=0xffffffff;for(let i=start;i<end;i++)c=crcTable[(c^b[i])&255]^(c>>>8);return (c^0xffffffff)>>>0}
function png(b) {
  let p=8,header=false,data=false
  while(p+12<=b.length){
    const n=b.readUInt32BE(p),type=ascii(b,p+4,4),end=p+8+n
    if(end+4>b.length||crc32(b,p+4,end)!==b.readUInt32BE(end))return false
    if(!header){if(type!=='IHDR'||n!==13||!dimensions(b.readUInt32BE(p+8),b.readUInt32BE(p+12)))return false;header=true}
    else if(type==='IHDR')return false
    if(type==='IDAT'&&n)data=true
    if(type==='IEND')return n===0&&data&&end+4===b.length
    p=end+4
  }
  return false
}
function gif(b) {
  if(b.length<14||!dimensions(b.readUInt16LE(6),b.readUInt16LE(8)))return false
  let p=13,frames=0
  const tableSize = flags => flags&128?3*(2**((flags&7)+1)):0
  p+=tableSize(b[10])
  const blocks=()=>{let bytes=0;while(p<b.length){const n=b[p++];if(!n)return bytes;if(p+n>b.length)return -1;p+=n;bytes+=n}return -1}
  while(p<b.length){
    const marker=b[p++]
    if(marker===0x3b)return frames>0&&p===b.length
    if(marker===0x21){if(p>=b.length)return false;p++;if(blocks()<0)return false;continue}
    if(marker!==0x2c||p+9>b.length)return false
    if(!dimensions(b.readUInt16LE(p+4),b.readUInt16LE(p+6)))return false
    p+=9+tableSize(b[p+8]);if(p>=b.length||b[p]<2||b[p]>8)return false;p++
    if(blocks()<=0)return false
    frames++
  }
  return false
}
function jpeg(b) {
  let p=2,frame=false,scan=false
  const frameMarkers=new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf])
  while(p<b.length){
    if(b[p++]!==0xff)return false
    while(b[p]===0xff)p++
    const marker=b[p++]
    if(marker===0xd9)return frame&&scan&&p===b.length
    if(marker===0||marker===0xd8||marker===undefined||p+2>b.length)return false
    const n=b.readUInt16BE(p);if(n<2||p+n>b.length)return false
    if(frameMarkers.has(marker)){
      if(n<8||!dimensions(b.readUInt16BE(p+5),b.readUInt16BE(p+3)))return false
      frame=true
    }
    p+=n
    if(marker===0xda){
      if(!frame||n<6)return false
      let payload=false
      while(p<b.length){
        if(b[p]!==0xff){payload=true;p++;continue}
        let next=p+1;while(b[next]===0xff)next++
        if(b[next]===0||b[next]>=0xd0&&b[next]<=0xd7){payload=true;p=next+1;continue}
        break
      }
      if(!payload)return false
      scan=true
    }
  }
  return false
}
function webpPayload(b,p,n,type){
  if(type==='VP8 '){return n>=11&&!(b[p]&1)&&b[p+3]===0x9d&&b[p+4]===1&&b[p+5]===0x2a&&dimensions(b.readUInt16LE(p+6)&0x3fff,b.readUInt16LE(p+8)&0x3fff)}
  if(type==='VP8L'){if(n<6||b[p]!==0x2f)return false;const bits=b.readUInt32LE(p+1);return dimensions((bits&0x3fff)+1,((bits>>>14)&0x3fff)+1)&&(bits>>>29)===0}
  return false
}
function webp(b){
  if(b.length<20||b.readUInt32LE(4)!==b.length-8)return false
  let p=12,images=0
  while(p+8<=b.length){
    const type=ascii(b,p,4),n=b.readUInt32LE(p+4),start=p+8,end=start+n,next=end+(n&1)
    if(next>b.length)return false
    if(type==='VP8X'&&(n!==10||!dimensions(b.readUIntLE(start+4,3)+1,b.readUIntLE(start+7,3)+1)))return false
    if(type==='VP8 '||type==='VP8L'){if(!webpPayload(b,start,n,type))return false;images++}
    if(type==='ANMF'){
      if(n<24||!dimensions(b.readUIntLE(start+6,3)+1,b.readUIntLE(start+9,3)+1))return false
      let q=start+16,frame=false
      while(q+8<=end){const t=ascii(b,q,4),size=b.readUInt32LE(q+4),payload=q+8,after=payload+size+(size&1);if(after>end)return false;if(t==='VP8 '||t==='VP8L'){if(!webpPayload(b,payload,size,t))return false;frame=true}q=after}
      if(q!==end||!frame)return false;images++
    }
    p=next
  }
  return p===b.length&&images>0
}
function imageExtension(b){
  if(!Buffer.isBuffer(b))return null
  if(b.subarray(0,8).equals(pngSignature)&&png(b))return '.png'
  if(b[0]===0xff&&b[1]===0xd8&&jpeg(b))return '.jpg'
  if(['GIF87a','GIF89a'].includes(ascii(b,0,6))&&gif(b))return '.gif'
  if(ascii(b,0,4)==='RIFF'&&ascii(b,8,4)==='WEBP'&&webp(b))return '.webp'
  return null
}
module.exports={imageExtension,MAX_SIDE,MAX_PIXELS}
