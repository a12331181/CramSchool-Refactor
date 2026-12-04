const test = require('node:test')
const assert = require('node:assert/strict')
const menu = require('../config/workspace-menu')
const page = require('../config/workspace-pages')
const links = m => m.groups.flatMap(g => g.items)
test('business navigation contains only permitted role entries and one active destination', () => {
  for (const isAdmin of [true,1,false,0,'1']) {
    const admin = isAdmin === true || isAdmin === 1
    const m = menu({isAdmin}, 'work-clock')
    assert.deepEqual(m.groups.map(g=>g.label), admin ? ['教務','校務','人事','財務','系統設定'] : ['教務','校務','人事'])
    assert.equal(links(m).filter(x=>x.active).length,1)
    assert.equal(links(m).find(x=>x.active).href,'/employee')
    assert.equal(links(m).some(x=>x.href.startsWith('/admin/')),admin)
    assert.equal(links(m).filter(x=>['courses','admin-courses'].includes(x.tab)).length,1)
    assert.equal(links(m).filter(x=>['students','admin-students'].includes(x.tab)).length,1)
  }
})
test('old course, student, payroll and expense routes select their business entry',()=>{
  for(const [tab,expected] of [['courses','admin-courses'],['students','admin-students'],['admin-payroll','hr'],['expenses','expenses'],['operating-report','operating-report'],['own-payroll','employee']]){
    assert.equal(links(menu({isAdmin:true},tab)).find(x=>x.active).tab,expected)
  }
  assert.equal(page('admin/expenses/report',{}).tab,'operating-report')
})
test('people sections do not expose administrator tabs to non-admins, and no teacher account has no personal tabs',()=>{
 const section=menu.workspaceSection
 assert.deepEqual(section({isAdmin:false},'hr',{}),[])
 assert.equal(section({isAdmin:true},'employee',{}).length,1)
 const own=section({isAdmin:true},'work-clock',{})
 assert.equal(own.length,5);assert.equal(own.find(x=>x.active).tab,'work-attendance');assert.ok(own.every(x=>!x.href.startsWith('/admin/')))
 assert.equal(section({isAdmin:1},'admin-payroll',{}).find(x=>x.active).tab,'admin-payroll')
})
test('employee directory filters survive detail and return, and invalid filter values do not survive',()=>{
 const {navigationFor,navigationUrl,returnUrl}=require('../utils/workspaceNavigation')
 const root='/admin/teachers?page=3&status=1&q=Lin&payKind=lesson&workMode=teaching_only'
 const detail=navigationUrl(navigationFor(root,true),'/admin/teachers/5')
 assert.equal(returnUrl(navigationFor(detail,true),'/admin/teachers'),root)
 const bad='/admin/teachers?page=3&payKind=invalid&workMode=admin'
 assert.equal(navigationFor(bad,true).current.href,'/admin/teachers?page=3')
})
test('old overview redirects without exposing admin-only paths; employee and HR hubs retain route guards',()=>{
 const fs=require('node:fs'),path=require('node:path'); const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8')
 assert.match(read('routes/adminDashboardRoutes.js'),/router\.get\('\/cramschool', authenticatedAdmin, \(req, res\) => res\.redirect\('\/cramschool'\)\)/)
 assert.match(read('routes/index.js'),/app\.get\('\/employee', authenticated, people\.employee\)/)
 assert.match(read('routes/index.js'),/app\.get\('\/admin\/hr', authenticatedAdmin, people\.hr\)/)
 const layout=read('views/layouts/workspace.handlebars');assert.match(layout,/action="\/logout" method="post"/);assert.match(layout,/name="_csrf"/)
})
