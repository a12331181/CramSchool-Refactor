const test=require('node:test'),assert=require('node:assert/strict')
const {createAnnouncementService}=require('../services/announcementService')
function fixture(){
 const tx={LOCK:{UPDATE:'UPDATE'}}, actor={id:2,isAdmin:true,isActive:true,sessionVersion:3},rows=[],audits=[]
 const create=values=>{const row={id:rows.length+1,version:0,deletedAt:null,...values};row.get=()=>Object.fromEntries(Object.entries(row).filter(([k,v])=>typeof v!=='function'));row.update=async(v,o)=>{assert.equal(o.transaction,tx);Object.assign(row,v);return row};rows.push(row);return row}
 const service=createAnnouncementService({sequelize:{transaction:fn=>fn(tx)},User:{findByPk:async(id,o)=>{assert.equal(o.lock,'UPDATE');return actor}},SchoolAnnouncement:{create:async(v,o)=>{assert.equal(o.transaction,tx);return create(v)},findByPk:async id=>rows.find(r=>r.id===id),findAndCountAll:async q=>{assert.deepEqual(q.where,{deletedAt:null});return{rows:rows.filter(r=>!r.deletedAt),count:rows.filter(r=>!r.deletedAt).length}}},AuditLog:{create:async(v,o)=>{assert.equal(o.transaction,tx);audits.push(v)}}},()=>new Date('2026-12-01T16:05:00Z'))
 return {service,actor,rows,audits}
}
test('announcement immediate Taipei publication, read for enabled accounts, admin-only versioned edits and soft deletes',async()=>{
 const {service,actor,rows,audits}=fixture(),viewer={...actor,isAdmin:false}
 assert.equal(await service.create({viewer,title:'公告',content:'文字'}),false)
 assert.equal(await service.create({viewer:{...actor,sessionVersion:2},title:'公告',content:'文字'}),false)
 const row=await service.create({viewer:actor,title:'公告',content:'<script>文字</script>'})
 assert.equal(row.publishedOn,'2026-12-02');assert.equal((await service.listPublished(viewer)).count,1)
 assert.equal((await service.listPublished({...viewer,isActive:false})).count,0)
 assert.equal(await service.update({viewer:actor,id:'1',version:'0',title:'更新',content:'內容'}),false)
 assert.ok(await service.update({viewer:actor,id:'1',version:'0',title:'更新',content:'內容',reason:'更正'}))
 assert.equal(await service.remove({viewer:actor,id:'1',version:'0'}),false)
 assert.ok(await service.remove({viewer:actor,id:'1',version:'1'}));assert.equal((await service.listPublished(viewer)).count,0);assert.equal(rows.length,1);assert.equal(audits[2].reason,null)
 assert.deepEqual(audits.map(a=>a.action),['create','update','delete']);assert.equal(audits[1].before.content,'<script>文字</script>');assert.equal(audits[2].before.publishedOn,'2026-12-02')
})
