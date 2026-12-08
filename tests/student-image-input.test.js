const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const Module=require('node:module')
const fixture=name=>path.join(__dirname,'fixtures/student-images',name)
function loadStorage(uploadDir) {
  const file=require.resolve('../utils/imageStorage'), original=Module._load
  delete require.cache[file]
  Module._load=function(request,parent,...args){if(parent?.filename===file&&request==='../config/runtime')return {getStorageConfig:()=>({uploadDir})};return original.call(this,request,parent,...args)}
  try{return require(file)}finally{Module._load=original;delete require.cache[file]}
}
test('valid JPEG PNG GIF WebP and animated images can be saved; truncated containers and oversized dimensions cannot',async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'stu-image-')),output=path.join(temp,'output')
  const storage=loadStorage(output)
  try{
    for(const name of ['valid.png','valid.jpg','valid.gif','valid.webp','animated.gif','animated.webp']){
      const input=fixture(name), bytes=await fs.readFile(input)
      const saved=await storage.saveImage({sourcePath:input})
      assert.equal(path.extname(saved.filename),path.extname(name));assert.deepEqual(await fs.readFile(path.join(output,saved.filename)),bytes)
      await storage.discardImage(saved.filename)
      const truncated=path.join(temp,'truncated');await fs.writeFile(truncated,bytes.subarray(0,bytes.length-1))
      await assert.rejects(storage.saveImage({sourcePath:truncated}),storage.UnsupportedImageError,name)
    }
    const signature=path.join(temp,'signature');await fs.writeFile(signature,Buffer.from('89504e470d0a1a0a','hex'))
    await assert.rejects(storage.saveImage({sourcePath:signature}),storage.UnsupportedImageError)
    await assert.rejects(storage.saveImage({sourcePath:fixture('oversized.png')}),storage.UnsupportedImageError)
    const huge=path.join(temp,'huge');await fs.writeFile(huge,Buffer.alloc(10*1024*1024+1))
    await assert.rejects(storage.saveImage({sourcePath:huge}),storage.UnsupportedImageError)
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
