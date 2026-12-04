const { latest, active } = require('./salaryAgreementRules')
const { PAY_LABELS } = require('./employeeDirectoryMetadata')
function presentEmployeeSalary({teacher,courses,agreements,today}) {
  const names=new Map(courses.map(c=>[c.id,c.name]))
  const selected=new Set([...new Set(agreements.map(a=>a.scope))].map(scope=>latest(agreements,scope,today)?.id))
  const history=agreements.map(a=>({...a,
    scopeLabel:a.CourseId==null?'通用':names.get(a.CourseId)??`班級 #${a.CourseId}`,
    kindLabel:PAY_LABELS[a.kind==='monthly'&&a.CourseId!=null?'monthly_coverage':a.kind]??a.kind,
    rateLabel:a.kind==='revenue_share'?`${(a.rate/100).toFixed(2)}%`:a.kind==='monthly'&&a.CourseId!=null?'月薪涵蓋':`NT$ ${a.rate.toLocaleString('en-US')}`,
    effectiveLabel:a.effectiveOn>today?'尚未生效':selected.has(a.id)?active(a)?'目前生效':'目前停用':'歷史版本',
    current:Boolean(selected.has(a.id)&&active(a))
  }))
  return {teacher,courses,today,history,current:history.filter(a=>a.current)}
}
module.exports={presentEmployeeSalary}
