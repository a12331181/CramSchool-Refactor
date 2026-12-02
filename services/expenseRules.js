const {getTaipeiMonthRange,isTaipeiDateKey}=require('../utils/date')
const {readReason}=require('../utils/accountLifecycle')
const MAX=2147483647
const ok=extra=>({ok:true,...extra}),fail=code=>({ok:false,code})
function int(v,max=MAX){if(typeof v==='string'&&/^(0|[1-9]\d*)$/.test(v))v=Number(v);return Number.isSafeInteger(v)&&v>=0&&v<=max?v:NaN}
const id=v=>int(v)>0?int(v):NaN
const amount=v=>v===null||v===''?null:int(v)
const month=v=>typeof v==='string'&&v>='2000-01'&&v<='9998-12'&&!!getTaipeiMonthRange(v)
function dueOn(m,day){const r=getTaipeiMonthRange(m);if(!month(m)||!Number.isInteger(day)||day<1||day>31)return null;const last=new Date(r.nextMonthStart+'T00:00:00Z');last.setUTCDate(0);return `${m}-${String(Math.min(day,last.getUTCDate())).padStart(2,'0')}`}
function fields(body){const name=readReason(body.name),a=amount(body.amount),leadDays=int(body.leadDays,365),reason=readReason(body.reason);return name&&name.length<=120&&!Number.isNaN(a)&&Number.isInteger(leadDays)&&reason?{name,amount:a,leadDays,reason}:null}
function versionFields(body){const f=fields(body),day=int(body.dueDay,31);return f&&month(body.effectiveMonth)&&day>=1&&['1','0'].includes(String(body.isActive))?{...f,effectiveMonth:body.effectiveMonth,dueDay:day,isActive:String(body.isActive)==='1'}:null}
function onceFields(body){const f=fields(body);return f&&month(body.billingMonth)&&isTaipeiDateKey(body.dueOn)?{...f,billingMonth:body.billingMonth,dueOn:body.dueOn}:null}
function effectiveVersion(versions,m){return versions.filter(v=>v.effectiveMonth<=m).sort((a,b)=>b.effectiveMonth.localeCompare(a.effectiveMonth))[0]??null}
module.exports={MAX,ok,fail,int,id,amount,month,dueOn,versionFields,onceFields,effectiveVersion}
