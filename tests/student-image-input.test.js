const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const Module=require('node:module')
const fixture=name=>path.join(__dirname,'fixtures/student-images',name)
function loadStorage(uploadDir, mockDecoder) {
  const file=require.resolve('../utils/imageStorage'), original=Module._load
  delete require.cache[file]
  Module._load=function(request,parent,...args){if(parent?.filename===file&&request==='../config/runtime')return {getStorageConfig:()=>({uploadDir})};if(parent?.filename===file&&request==='./profileImageDecoder'&&mockDecoder)return mockDecoder;return original.call(this,request,parent,...args)}
  try{return require(file)}finally{Module._load=original;delete require.cache[file]}
}
test('static image structure rejects animation, truncation and oversized input before native decoding',async()=>{
  const {imageExtension}=require('../utils/imageStructure')
  for(const name of ['valid.png','valid.jpg','valid.gif','valid.webp','orientation.jpg','alpha-metadata.png']){
    const bytes=await fs.readFile(fixture(name))
    assert.equal(imageExtension(bytes),path.extname(name))
    assert.equal(imageExtension(bytes.subarray(0,bytes.length-1)),null,name)
  }
  for(const name of ['animated.gif','animated.webp','animated.png','oversized.png'])assert.equal(imageExtension(await fs.readFile(fixture(name))),null,name)
  assert.equal(imageExtension(await fs.readFile(fixture('invalid-raster.png'))),'.png','container is valid but raster is not')
})
test('profile storage serializes decoding, rejects busy requests and releases the slot after failure',async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'stu-image-')),output=path.join(temp,'output')
  const errors=require('../utils/profileImageDecoder')
  let enter, release, fail=false, calls=0
  const started=new Promise(r=>{enter=r}), wait=new Promise(r=>{release=r})
  const storage=loadStorage(output,{...errors,normalizeProfileImage:async()=>{calls++;if(fail)throw new errors.UnsupportedImageError('synthetic failure');enter();await wait;return fs.readFile(fixture('valid.webp'))}})
  try{
    const first=storage.saveImage({sourcePath:fixture('valid.png')})
    await started
    await assert.rejects(storage.saveImage({sourcePath:fixture('valid.jpg')}),storage.ImageProcessingBusyError)
    release()
    const saved=await first
    assert.equal(path.extname(saved.filename),'.webp')
    assert.equal(saved.url,'/upload/'+saved.filename)
    fail=true
    await assert.rejects(storage.saveImage({sourcePath:fixture('valid.jpg')}),storage.UnsupportedImageError)
    assert.deepEqual(await fs.readdir(output),[saved.filename])
    fail=false
    const second=await storage.saveImage({sourcePath:fixture('valid.jpg')})
    assert.equal(calls,3)
    await storage.discardImage(second.filename)
    await storage.discardImage(saved.filename)
    assert.deepEqual(await fs.readdir(output),[])
    const huge=path.join(temp,'huge');await fs.writeFile(huge,Buffer.alloc(10*1024*1024+1))
    for(const input of [huge,fixture('animated.png'),fixture('animated.gif'),fixture('animated.webp'),fixture('oversized.png')])await assert.rejects(storage.saveImage({sourcePath:input}),storage.UnsupportedImageError)
    assert.equal(calls,3,'unsafe containers never reach decoder')
  }finally{release();await fs.rm(temp,{recursive:true,force:true})}
})
test('native Sharp 0.35.6 fully decodes and normalizes static photos, strips metadata and rejects invalid raster',async()=>{
  const sharp=require('sharp')
  assert.equal(sharp.versions.sharp,'0.35.6')
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'stu-image-')),output=path.join(temp,'output')
  const storage=loadStorage(output)
  try{
    for(const name of ['valid.png','valid.jpg','valid.gif','valid.webp','orientation.jpg','alpha-metadata.png']){
      const saved=await storage.saveImage({sourcePath:fixture(name)})
      assert.equal(path.extname(saved.filename),'.webp')
      const meta=await sharp(await fs.readFile(path.join(output,saved.filename))).metadata()
      assert.equal(meta.format,'webp');assert.ok(meta.width<=1024&&meta.height<=1024)
      for(const key of ['exif','icc','xmp','iptc','orientation'])assert.equal(meta[key],undefined,key)
      if(name==='orientation.jpg'){assert.equal(meta.width,512);assert.equal(meta.height,1024)}
      if(name==='alpha-metadata.png'){assert.equal(meta.width,23);assert.equal(meta.height,31);assert.equal(meta.hasAlpha,true)}
      await storage.discardImage(saved.filename)
    }
    for(const name of ['animated.gif','animated.webp','animated.png','oversized.png','invalid-raster.png'])await assert.rejects(storage.saveImage({sourcePath:fixture(name)}),storage.UnsupportedImageError,name)
    assert.deepEqual(await fs.readdir(output),[])
  }finally{await fs.rm(temp,{recursive:true,force:true})}
})
test('multipart field bytes cover 2000 Chinese and astral characters, service still enforces logical limit',()=>{
 const {normalizeStudentNote}=require('../services/studentAuditRules')
 const file=require.resolve('../middlewares/upload'),original=Module._load
 let limits
 Module._load=function(request,parent,...args){if(parent?.filename===file){if(request==='multer')return options=>{limits=options.limits;return {}};if(request==='../config/runtime')return {getStorageConfig:()=>({tempDir:'/unused'})}}return original.call(this,request,parent,...args)}
 try{delete require.cache[file];require(file)}finally{Module._load=original;delete require.cache[file]}
 for(const note of ['字'.repeat(2000),'😀'.repeat(2000),'\n'.repeat(1999)+'字']){assert.equal(normalizeStudentNote(note).ok,true);assert.ok(Buffer.byteLength(note.replace(/\n/g,'\r\n'))<=limits.fieldSize)}
 assert.equal(normalizeStudentNote('字'.repeat(2001)).ok,false);assert.equal(normalizeStudentNote('😀'.repeat(2001)).ok,false)
 assert.equal(normalizeStudentNote('字\r\n'.repeat(1000)).ok,true)
})
