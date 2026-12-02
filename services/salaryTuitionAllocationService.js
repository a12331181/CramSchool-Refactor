const {runWriteTransaction}=require('../utils/writeTransaction')
const {issuedPlans,checkPlan,allocateReceipts}=require('./salaryTuitionAllocationRules')
const {HEADER,ITEMS,inspectIssuedSnapshot}=require('./tuitionIssuedSnapshotRules')
const {isTaipeiDateKey}=require('../utils/date')
function createSalaryTuitionAllocationService(db,readFinancial,buildPayableItems,now=()=>new Date()){
 const {sequelize,TuitionBill,TuitionBillItem,TuitionPaymentAllocation,Payment,SalaryTuitionPlan}=db
 async function read(transaction){
  const opts={raw:true,transaction},bills=await TuitionBill.findAll({...opts,attributes:HEADER,where:{status:'issued'}})
  if(!bills.length)return {items:[],issues:[]}
  const lines=await TuitionBillItem.findAll({...opts,attributes:ITEMS,where:{TuitionBillId:bills.map(b=>b.id)}}),byBill=new Map(bills.map(b=>[b.id,[]]));for(const line of lines)byBill.get(line.TuitionBillId)?.push(line)
  const financial=await readFinancial(bills,transaction),courseLines=lines.filter(l=>l.kind==='course_fee'),rawAllocations=courseLines.length?await TuitionPaymentAllocation.findAll({...opts,where:{TuitionBillItemId:courseLines.map(l=>l.id)}}):[],payments=rawAllocations.length?await Payment.findAll({...opts,where:{id:[...new Set(rawAllocations.map(a=>a.PaymentId))]}}):[],paymentById=new Map(payments.map(p=>[p.id,p])),byItem=new Map()
  for(const a of rawAllocations){if(!byItem.has(a.TuitionBillItemId))byItem.set(a.TuitionBillItemId,[]);byItem.get(a.TuitionBillItemId).push(a)}
  const storedPlans=courseLines.length?await SalaryTuitionPlan.findAll({...opts,where:{TuitionBillItemId:courseLines.map(l=>l.id)}}):[],plansByItem=new Map(storedPlans.map(p=>[p.TuitionBillItemId,p]))
  const items=[],issues=[]
  for(const bill of bills){const f=financial.get(bill.id),snapshot=inspectIssuedSnapshot(bill,byBill.get(bill.id));for(const line of byBill.get(bill.id).filter(l=>l.kind==='course_fee'&&l.amount>0)){
   const issue=code=>issues.push({code,billId:bill.id,itemId:line.id,courseId:line.CourseId,calendarIds:line.sourceSnapshot?.calendars?.map(c=>c.calendarId)??[]})
   if(snapshot!=='verified'){issue('ISSUED_SOURCE_UNVERIFIED');continue}
   if(!f?.paymentStatus?.ok||!f.paymentAllocation?.ok||!f.paymentAllocation.itemized||!f.refundLedger?.ok||f.refundLedger.hasUnassignedRefunds){issue('TUITION_LEDGER_REVIEW');continue}
   const item=f.paymentAllocation.items.find(i=>i.itemId===line.id);if(!item){issue('TUITION_ITEM_UNKNOWN');continue}
   if(item.amount===0)continue
   const saved=plansByItem.get(line.id),plan=checkPlan(saved,line,bill,item.amount);if(!plan){issue(saved?'SESSION_PLAN_REVIEW':'SESSION_PLAN_BACKFILL_REQUIRED');continue}
   const receipts=[];let invalid=false
   for(const a of byItem.get(line.id)??[]){const p=paymentById.get(a.PaymentId),active=item.receipts.find(r=>r.allocationId===a.id),corrected=p&&(p.isPaid===false||p.isPaid===0)&&p.correctedAt&&Number.isSafeInteger(p.correctedBy)&&p.correctedBy>0&&typeof p.correctionReason==='string'&&p.correctionReason.trim()&&p.TuitionPaymentGroupId===null
    if(!p||p.TuitionBillId!==bill.id||p.TuitionId!==null||!isTaipeiDateKey(p.time)||(!active&&!corrected)||(active&&(active.amount!==a.amount||active.paymentId!==p.id))){invalid=true;break}
    receipts.push({allocationId:a.id,paymentId:p.id,amount:a.amount,paidOn:p.time,recordedAt:p.createdAt,corrected:Boolean(corrected),correctedAt:p.correctedAt??null})
   }
   if(invalid||receipts.filter(r=>!r.corrected).length!==item.receipts.length){issue('RECEIPT_SOURCE_UNKNOWN');continue}
   const allocationIds=new Set(receipts.map(r=>r.allocationId)),refunds=f.refundLedger.rows.flatMap(r=>r.items.filter(i=>allocationIds.has(i.allocationId)).map(i=>({refundId:r.id,allocationId:i.allocationId,refundedOn:r.refundedOn,amount:i.amount})))
   const result=allocateReceipts(plan,receipts,refunds);if(!result.ok){issue(result.code);continue}
   items.push({billId:bill.id,itemId:line.id,courseId:line.CourseId,billingMonth:bill.billingMonth,issuedSnapshotHash:bill.issuedSnapshotHash,planSnapshotId:saved.id,planOrigin:saved.origin,...result})
  }}return {items,issues}
 }
 // Old bills may only be reconstructed from a verifiable immutable issue snapshot. No guess, no overwrite.
 async function backfill({signal}={}){
  const bills=await TuitionBill.findAll({attributes:HEADER,where:{status:'issued'},raw:true,order:[['id','ASC']]}),verified=bills.filter(b=>/^[a-f0-9]{64}$/.test(b.issuedSnapshotHash??''));if(!verified.length)return
  const lines=await TuitionBillItem.findAll({attributes:ITEMS,where:{TuitionBillId:verified.map(b=>b.id)},raw:true}),byBill=new Map(verified.map(b=>[b.id,[]]));for(const i of lines)byBill.get(i.TuitionBillId)?.push(i);const valid=new Set(verified.filter(b=>inspectIssuedSnapshot(b,byBill.get(b.id))==='verified').map(b=>b.id)),course=lines.filter(i=>valid.has(i.TuitionBillId)&&i.kind==='course_fee'&&i.amount>0);if(!course.length)return
  const existing=await SalaryTuitionPlan.findAll({attributes:['TuitionBillItemId'],where:{TuitionBillItemId:course.map(i=>i.id)},raw:true}),ids=new Set(existing.map(p=>p.TuitionBillItemId)),targets=[...new Set(course.filter(i=>!ids.has(i.id)).map(i=>i.TuitionBillId))].slice(0,50)
  for(const billId of targets){if(signal?.aborted)break;await runWriteTransaction(sequelize,{},async transaction=>{
   const locked={transaction,lock:transaction.LOCK.UPDATE},b=await TuitionBill.findByPk(billId,locked);if(!b||b.status!=='issued')return {ok:true}
   const items=await TuitionBillItem.findAll({...locked,raw:true,attributes:ITEMS,where:{TuitionBillId:billId}});if(inspectIssuedSnapshot(b,items)!=='verified')return {ok:true}
   const plans=issuedPlans(b,items,buildPayableItems(items,b.totalAmount),b.issuedSnapshotHash,'verified_backfill',now());for(const plan of plans){const old=await SalaryTuitionPlan.findOne({...locked,where:{TuitionBillItemId:plan.TuitionBillItemId}});if(!old)await SalaryTuitionPlan.create(plan,{transaction})}return {ok:true}
  })}
 }
 return {read,backfill}
}
function salaryTuitionAllocationService(){return createSalaryTuitionAllocationService(require('../models'),require('./tuitionBillFinancialService').getIssuedTuitionBillFinancialData,require('./tuitionPaymentAllocationService').buildPayableItems)}
module.exports={createSalaryTuitionAllocationService,salaryTuitionAllocationService}
