const test=require('node:test'),assert=require('node:assert/strict')
const { createAdminAnnouncementController }=require('../controllers/adminAnnouncementController')
const { navigationFor,navigationUrl,returnUrl,workspaceNavigation }=require('../utils/workspaceNavigation')
const page=require('../config/workspace-pages')
const root='/admin/announcements', admin={id:1,isActive:true,isAdmin:true}
const teacher={...admin,isAdmin:false}
function fixture(service={}) {
 const error=(res,status,message)=>{res.output={status,message};return res.output}
 const controller=createAdminAnnouncementController(()=>service,error)
 function context({user=admin,query={},params={},body={},url=root,method='GET'}={}) {
   const req={user,query,params,body,method}
   const res={locals:{workspaceNav:navigationFor(url,user.isAdmin,method)},render(view,data){this.output={view,data};return this.output},redirect(...args){this.output={redirect:args};return this.output}}
   return {req,res}
 }
 return {controller,context}
}
test('all administrator announcement actions and old GET reject teacher or disabled admin before service access',async()=>{
 const {controller,context}=fixture(new Proxy({}, {get(){throw Error('unauthorized query')}}))
 for(const user of [teacher,{...admin,isActive:false},undefined]) {
   // Explicitly test missing account rather than the fixture default.
   for(const handler of ['index','createForm','create','detail','editForm','update','remove','legacyList']) {
     const {req,res}=context({user:user??teacher});req.user=user
     await controller[handler](req,res);assert.equal(res.output.status,403,handler)
   }
 }
})
test('directory page two computes true sequence from offset and clamps out-of-range pages',async()=>{
 const {controller,context}=fixture({listForAdmin:async (user,options)=>{
   assert.equal(user,admin);assert.equal(options.limit,20)
   return {rows:options.offset===20?[{id:70,title:'a'},{id:4,title:'b'}]:[],count:22}
 }})
 let c=context({query:{page:'2'}});await controller.index(c.req,c.res)
 assert.equal(c.res.output.view,'admin/announcements/index')
 assert.deepEqual(c.res.output.data.announcements.map(r=>[r.id,r.rowNumber]),[[70,21],[4,22]])
 c=context({query:{page:'9'}});await controller.index(c.req,c.res);assert.deepEqual(c.res.output.redirect,[root+'?page=2'])
 c=context({query:{page:['1','2']}});await controller.index(c.req,c.res);assert.equal(c.res.output.status,400)
})
test('detail and edit distinguish missing records, preserve page through update and delete; create returns to page one',async()=>{
 const calls=[]
 const row={id:9,title:'title',version:2}
 const {controller,context}=fixture({getForAdmin:async (user,id)=>id==='9'?row:null,
   update:async input=>{calls.push(['update',input]);return row},remove:async input=>{calls.push(['remove',input]);return row},create:async input=>{calls.push(['create',input]);return row}})
 const origin=root+'?page=3';const nav=navigationFor(origin,true)
 let c=context({params:{id:'9'}});await controller.detail(c.req,c.res);assert.equal(c.res.output.data.announcement,row)
 c=context({params:{id:'0'}});await controller.editForm(c.req,c.res);assert.equal(c.res.output.status,404)
 for(const [action,method,target] of [['update','POST',root+'/9'],['remove','DELETE',root+'/9?_method=DELETE']]) {
   c=context({params:{id:'9'},body:{version:'2',title:'x',content:'y',reason:'why'},method,url:navigationUrl(nav,target)})
   await controller[action](c.req,c.res);assert.deepEqual(c.res.output.redirect,[303,origin]);assert.equal(calls.at(-1)[0],action)
 }
 c=context({method:'POST',url:navigationUrl(nav,root)});await controller.create(c.req,c.res);assert.deepEqual(c.res.output.redirect,[303,root])
 c=context({query:{page:'3'}});await controller.legacyList(c.req,c.res);assert.deepEqual(c.res.output.redirect,[origin])
})
test('announcement breadcrumbs and form links retain administrator directory page; teacher cannot select admin origin',()=>{
 const origin=root+'?page=2', edit=navigationUrl(navigationFor(origin,true),root+'/9/edit')
 const nav=navigationFor(edit,true)
 const result=page('admin/announcements/edit',{user:admin,workspaceNav:nav})
 assert.deepEqual(result.breadcrumbs.map(b=>b.label),['管理','公告管理','修改公告'])
 assert.equal(result.breadcrumbs[1].href,origin)
 assert.equal(returnUrl(nav,root),origin)
 assert.equal(navigationFor(edit,false).root,null)
})

test('announcement breadcrumbs match approved management group for every view and numeric admin role',()=>{
 for(const isAdmin of [true,1]) {
   const user={...admin,isAdmin}
   const origin=root+'?page=3'
   for(const [view,suffix,title] of [['index','','公告管理'],['create','/create','新增公告'],['detail','/9','公告內容'],['edit','/9/edit','修改公告']]) {
     const res={locals:{}}
     const url=suffix?root+suffix+'?navFrom='+encodeURIComponent(origin):origin
     workspaceNavigation({originalUrl:url,user,method:'GET'},res,()=>{})
     const trail=page('admin/announcements/'+view,{user,...res.locals}).breadcrumbs
     assert.deepEqual(trail[0],{label:'管理'})
     assert.deepEqual(trail.at(-1),{label:title,current:true})
     assert.equal(trail.length,suffix?3:2)
     if(suffix) assert.deepEqual(trail[1],{label:'公告管理',href:origin})
   }
 }
 const user={...admin,isAdmin:false}
 const trail=page('admin/announcements/edit',{user,workspaceNav:navigationFor(root+'/9/edit',false)}).breadcrumbs
 assert.ok(trail.every(crumb=>!crumb.href?.startsWith('/admin/')))
 assert.equal(trail[0].label,'校務總覽')
})
