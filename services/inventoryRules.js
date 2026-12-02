const {readNonNegativeInt32,readPositiveId}=require('../utils/formNumbers')
const {readReason}=require('../utils/accountLifecycle')
const MAX=2147483647
const clean=(value,max)=>typeof value==='string'&&value.trim()&&!/[\u0000-\u001f\u007f]/.test(value)&&value.trim().length<=max?value.trim():null
function metadata(body){
 const name=clean(body.name,120),unit=clean(body.unit,40)
 const nameKey=name?.normalize('NFKC').toLowerCase()
 return name&&unit&&nameKey.length<=120?{name,nameKey,unit}:null
}
function movement(quantity,kind,amount){
 if(!Number.isInteger(quantity)||quantity<0||quantity>MAX||!Number.isInteger(amount)||amount<0||amount>MAX)return null
 if(!['in','out','return','count'].includes(kind)||kind!=='count'&&amount===0)return null
 const delta=kind==='count'?amount-quantity:kind==='out'?-amount:amount
 const balanceAfter=quantity+delta
 return balanceAfter>=0&&balanceAfter<=MAX?{delta,balanceAfter}:null
}
function nextBalance(quantity,delta){
 if(!Number.isInteger(quantity)||quantity<0||quantity>MAX||!Number.isInteger(delta)||Math.abs(delta)>MAX)return null
 const value=quantity+delta
 return value>=0&&value<=MAX?value:null
}
// 更正以沖銷原始增減量，不覆寫原紀錄，也不能獨立沖銷移轉的一側。
function correction(quantity,original){
 if(!original||!['initial','in','out','return','count'].includes(original.kind)||!Number.isInteger(original.delta))return null
 const delta=-original.delta
 const balanceAfter=nextBalance(quantity,delta)
 return balanceAfter===null?null:{delta,balanceAfter}
}
function destination(value){
 if(typeof value!=='string'||value.length>32)return null
 const parts=value.split(':')
 if(parts.length!==3)return null
 const [courseId,itemId,version]=[readPositiveId(parts[0]),readPositiveId(parts[1]),readNonNegativeInt32(parts[2])]
 return Number.isInteger(courseId)&&Number.isInteger(itemId)&&Number.isInteger(version)&&version<MAX?{courseId,itemId,version}:null
}
function transferBalances(source,target,amount){
 if(!Number.isInteger(amount)||amount<=0||amount>MAX||source.unit!==target.unit)return null
 const out=nextBalance(source.quantity,-amount),into=nextBalance(target.quantity,amount)
 return out===null||into===null?null:{out,into}
}
// 空字串或未填表示不啟用提醒；0 是合法的安全庫存。
function safetyStock(value){
 if(value===undefined||value==='')return null
 return readNonNegativeInt32(value)
}
function lowStock(item){
 return active(item)&&Number.isInteger(item.safetyStock)&&item.safetyStock>=0&&Number.isInteger(item.quantity)&&item.quantity<=item.safetyStock
}
const active=row=>row?.isActive===true||row?.isActive===1
const fail=code=>({ok:false,code})
const ok=data=>({ok:true,...data})
module.exports={MAX,metadata,movement,nextBalance,correction,destination,transferBalances,safetyStock,lowStock,active,fail,ok,readReason,readNonNegativeInt32,readPositiveId}
