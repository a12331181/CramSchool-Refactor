const {isRequestKey,digestOrderedRequest}=require('./writeRequest')
const METHODS=Object.freeze({cash:'現金',transfer:'轉帳',other:'其他'})
function readPaymentEvidence({method,note}={}) {
  if (typeof method!=='string' || !Object.hasOwn(METHODS,method) || (note!==undefined&&(typeof note!=='string'||note.trim().length>255))) return null
  return {method,note:note?.trim()??''}
}
function paymentMethodText(method) { return typeof method==='string' && Object.hasOwn(METHODS,method)?METHODS[method]:'未記錄／待核對' }
function singleReceiptEvidence(input) {
  const evidence=readPaymentEvidence(input)
  if (!evidence||!isRequestKey(input.requestKey)) return null
  const selected=input.selectedItemIds===undefined?null:[...input.selectedItemIds].sort((a,b)=>a-b)
  return {...evidence,requestKey:input.requestKey,requestDigest:digestOrderedRequest(['single-tuition-receipt-v1',input.billId,input.billVersion,input.actorId,input.paidOn,input.amount??null,selected,evidence.method,evidence.note])}
}
function previousSingleReceipt(row,billId,requestDigest) {
  if (row.TuitionBillId!==billId||row.requestDigest!==requestDigest) return {ok:false,code:'PAYMENT_REQUEST_CONFLICT'}
  if (row.isPaid!==true&&row.isPaid!==1) return {ok:false,code:'PAYMENT_ALREADY_CORRECTED'}
  return {ok:true,changed:false,replayed:true,billId,paymentId:row.id,receivedAmount:row.amount}
}
module.exports={readPaymentEvidence,paymentMethodText,singleReceiptEvidence,previousSingleReceipt}
