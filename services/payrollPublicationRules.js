const {payrollState}=require('./payrollLedgerRules')
const PUBLICATION={LEGACY:'legacy',PENDING:'pending',PUBLISHED:'published'}
const isPublished=row=>row?.status==='verified'&&[PUBLICATION.LEGACY,PUBLICATION.PUBLISHED].includes(row.publicationStatus)
const canPublish=row=>row?.status==='verified'&&row.publicationStatus===PUBLICATION.PENDING
function publicationLabel(row){
 if(row.status==='draft')return '草稿'
 if(canPublish(row))return '已核對・待公布'
 if(isPublished(row))return row.publicationStatus===PUBLICATION.LEGACY?'已公布（舊版沿用）':'已公布'
 return '狀態待核對'
}
function payrollSummary(row,events,today){
 const state=row.status==='verified'?payrollState(row,events,today):null
 const paymentLabel=!state?'尚未核對':!state.ok?'帳務待核對':state.remaining===0?'已結清':state.net>0?'部分發放':'尚未發放'
 return {id:row.id,TeacherId:row.TeacherId,salaryMonth:row.salaryMonth,status:row.status,publicationStatus:row.publicationStatus,publicationLabel:publicationLabel(row),published:isPublished(row),pending:canPublish(row),draft:row.status==='draft',amount:row.amount,currentAmount:row.currentAmount,verifiedAt:row.verifiedAt,paid:state?.ok?state.net:null,remaining:state?.ok?state.remaining:null,paymentLabel}
}
module.exports={PUBLICATION,isPublished,canPublish,publicationLabel,payrollSummary}
