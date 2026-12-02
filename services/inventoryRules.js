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
const active=row=>row?.isActive===true||row?.isActive===1
const fail=code=>({ok:false,code})
const ok=data=>({ok:true,...data})
module.exports={MAX,metadata,movement,nextBalance,correction,active,fail,ok,readReason,readNonNegativeInt32,readPositiveId}
