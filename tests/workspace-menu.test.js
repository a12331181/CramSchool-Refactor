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
