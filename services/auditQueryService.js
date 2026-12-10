const { isEffectiveAdmin } = require('../utils/accountLifecycle')
const { readPositiveId } = require('../utils/formNumbers')
const { isTaipeiDateKey, formatTaipeiDateTime } = require('../utils/date')
const { accountLabel } = require('../utils/accountLabel')
// Explicit allowlists: unknown or nested values are never serialized into HTML.
const modules = {
  Student:['學生管理',{status:'學籍',grade:'年級',version:'版本',lastGradePromotionSchoolYear:'最近批次升級學年度',courseId:'課程 ID',enrollmentId:'選課 ID',startsOn:'開始日期',endsOn:'結束日期',name:'姓名（遮罩）',sex:'性別（遮罩）',birth:'生日（遮罩）',school:'學校（遮罩）',tel:'電話（遮罩）',address:'地址（遮罩）',image:'照片（遮罩）',teachingNote:'共用備註（遮罩）',administrativeNote:'行政備註（遮罩）'}],
  SchoolAnnouncement:['校務公告',{title:'標題',content:'內容',publishedOn:'發布日期',deletedAt:'刪除時間'}],
  meeting:['會議紀錄',{subject:'主題',date:'開會日期',organizerId:'主持人',participants:'參與者',content:'內容',attachments:'附件編號',richText:'內文格式',deletedAt:'刪除時間'}],
  diary:['教師日誌',{date:'日期',content:'內容',subject:'主題',deletedAt:'刪除時間',CalendarId:'課堂 ID',attachments:'附件編號',attachmentNames:'附件名稱',richText:'內文格式'}],
  CourseInventory:['教材庫存',{name:'教材名稱',quantity:'庫存數量',unit:'單位',safetyStock:'安全庫存',isActive:'啟用狀態',transferId:'移轉編號'}],
  Course:['課程管理',{name:'名稱',status:'狀態',isActive:'啟用狀態',TeacherId:'教師 ID',price:'金額'}],
  Calendar:['課堂管理',{startAt:'開始時間',endAt:'結束時間',status:'狀態',TeacherId:'教師 ID',ClassroomId:'教室 ID'}],
  Attend:['學生點名',{status:'狀態',isAttend:'出席',attendanceStatus:'出缺勤狀態',CalendarId:'課堂 ID',StudentId:'學生 ID'}],
  MakeupLesson:['補課管理',{status:'狀態',decision:'補償決定'}], MakeupAttempt:['補課紀錄',{status:'狀態',CalendarId:'課堂 ID'}],
  Classroom:['教室管理',{name:'教室名稱',isActive:'啟用狀態',code:'編號'}], CoursePrefix:['課程序號前綴',{name:'名稱',prefix:'前綴',isActive:'啟用狀態'}],
  User:['帳號管理',{isActive:'啟用狀態',isAdmin:'管理員權限',sessionVersion:'工作階段版本'}], Teacher:['教師管理',{status:'狀態',UserId:'帳號 ID',isActive:'啟用狀態',sessionVersion:'工作階段版本'}],
  ExpenseTemplate:['固定支出',{name:'名稱',amount:'金額',isActive:'啟用狀態',effectiveMonth:'生效月份'}], ExpenseObligation:['營運支出',{name:'名稱',amount:'金額',billingMonth:'支出月份',status:'狀態',dueOn:'到期日'}],
  TuitionBill:['學費帳單',{status:'狀態',amount:'金額',totalAmount:'總金額',billingMonth:'帳單月份',paidAmount:'已付款',remainingAmount:'未付餘額',receivedAmount:'收款金額',paymentId:'收款 ID',paidOn:'付款日期',refundAmount:'退款金額'}], TuitionPaymentGroup:['合併收款',{amount:'金額',status:'狀態'}],
  PayrollStatement:['教師薪資',{amount:'金額',status:'狀態',salaryMonth:'薪資月份',version:'版本',publicationStatus:'公布狀態'}],
  TeacherClockCorrection:['打卡更正',{status:'狀態'}], ShiftTemplate:['排班設定',{status:'狀態',isActive:'啟用狀態'}],TeacherShift:['教師排班',{status:'狀態',startAt:'開始時間',endAt:'結束時間'}],
  TeacherAttendanceReview:['出勤核對',{status:'狀態',month:'月份'}], TeacherLeaveRequest:['教師請假',{status:'狀態',startAt:'開始時間',endAt:'結束時間'}], TeacherLeaveType:['假別設定',{name:'名稱',isActive:'啟用狀態'}], TeacherWorkPolicy:['教師工作制度',{status:'狀態',effectiveMonth:'生效月份'}], SessionEnrollmentGrant:['課堂資格',{status:'狀態',CalendarId:'課堂 ID'}]
}
const actions = {update_teaching_note:'修改共用備註',enrollment_add:'選課',enrollment_end:'退選',departure:'離校',reentry:'重新入校',grade_promotion:'批次升年級',create:'新增',update:'修改',delete:'刪除',configure:'設定',verify:'核對',publish:'公布',revoke:'撤銷',transfer_out:'移轉出庫',transfer_in:'移轉入庫',role_change:'角色異動',activation_change:'啟停異動',employment_change:'人事異動',password_reset:'密碼重設',password_reset_issue:'建立密碼重設',password_reset_revoke:'撤銷密碼重設'}
const own = (obj,key) => Object.hasOwn(obj,key)
const definition = type => own(modules,type) ? modules[type] : [type,{}]
const actionLabel = value => own(actions,value) ? actions[value] : value
function parseFilters(query={}) {
  const fields=['type','action','actor','from','to','q','entity','detail']
  const result={}
  for (const key of fields) {
    const value=query[key]??''
    if(typeof value!=='string'||value.length>100) return null
    result[key]=value.trim()
  }
  if (['type','action'].some(k=>result[k]&&!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(result[k]))) return null
  if (['actor','entity','detail'].some(k=>result[k]&&!Number.isSafeInteger(readPositiveId(result[k])))) return null
  if (['from','to'].some(k=>result[k]&&!isTaipeiDateKey(result[k])) || (result.from&&result.to&&result.from>result.to)) return null
  return result
}
function safeValue(key,value,people) {
  if(value===null||value===undefined) return '—'
  if(key==='publicationStatus'){const states={legacy:'舊版沿用',pending:'待公布',published:'已公布'};return typeof value==='string'&&own(states,value)?states[value]:'狀態待核對'}
  if(key==='organizerId'&&Number.isSafeInteger(value)) return people.get(value)||`帳號 #${value}`
  if(key==='participants'&&Array.isArray(value)) return value.filter(Number.isSafeInteger).map(id=>people.get(id)||`帳號 #${id}`).join('、')||'未指定'
  if(key==='attachmentNames'&&Array.isArray(value)) return value.filter(f=>f && Number.isSafeInteger(f.id)&&typeof f.name==='string').map(f=>`${f.name.slice(0,180)} (#${f.id})`).join('、')||'無'
  if(key==='attachments'&&Array.isArray(value)) return value.filter(Number.isSafeInteger).join('、')||'無'
  if(typeof value==='boolean') return value?'是':'否'
  if(typeof value==='string'||typeof value==='number') return String(value)
  return '（不顯示結構化資料）'
}
function presentAudit(row,people=new Map()) {
  const [module,fields]=definition(row.entityType)
  const before=row.before&&typeof row.before==='object'?row.before:{}
  const after=row.after&&typeof row.after==='object'?row.after:{}
  const changes=[]
  for(const [key,label] of Object.entries(fields)) {
    if(!own(before,key)&&!own(after,key))continue
    const mask = row.entityType==='Student' && ['name','sex','birth','school','tel','address','image','teachingNote','administrativeNote'].includes(key)
    const display = v => mask && v != null ? (v==='empty'?'空白':'已設定（遮罩）') : safeValue(key,v,people)
    const a=display(before[key]), b=display(after[key])
    if(a!==b || (mask && ((Array.isArray(before.fields)&&before.fields.includes(key))||(Array.isArray(after.fields)&&after.fields.includes(key)))))changes.push({label,before:a,after:b})
  }
  const titleKey=['meeting','diary'].includes(row.entityType)?'subject':row.entityType==='SchoolAnnouncement'?'title':row.entityType!=='Student'&&own(fields,'name')?'name':null
  const name=titleKey&&(after[titleKey]??before[titleKey])
  return {id:row.id,entityId:row.entityId,module,action:actionLabel(row.action),actor:people.get(row.actorId)||`帳號 #${row.actorId}`,time:formatTaipeiDateTime(new Date(row.occurredAt)),title:typeof name==='string'?name:`${module} #${row.entityId}`,changes,
    reason:own(modules,row.entityType)&&(row.entityType!=='User'||['role_change','activation_change'].includes(row.action))&&(row.entityType!=='Teacher'||row.action==='employment_change')&&typeof row.reason==='string'?row.reason:null,
    requestId:row.requestId,limited:!['meeting','diary','SchoolAnnouncement'].includes(row.entityType)}
}
function createAuditQueryService({AuditLog,User,Sequelize}) {
  const {Op,fn,col,where:expression}=Sequelize
  async function list(viewer,filters,{offset=0,limit=20}={}) {
    if(!isEffectiveAdmin(viewer)||!filters||!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>50)return null
    const accounts=await User.findAll({attributes:['id','name','userNo'],raw:true,order:[['id','ASC']]})
    const people=new Map(accounts.map(a=>[a.id,accountLabel(a)]))
    const where={}
    if(filters.type)where.entityType=filters.type
    if(filters.action)where.action=filters.action
    if(filters.actor)where.actorId=Number(filters.actor)
    if(filters.entity)where.entityId=Number(filters.entity)
    if(filters.from||filters.to) {
      where.occurredAt={}
      if(filters.from)where.occurredAt[Op.gte]=new Date(`${filters.from}T00:00:00+08:00`)
      if(filters.to)where.occurredAt[Op.lt]=new Date(new Date(`${filters.to}T00:00:00+08:00`).getTime()+86400000)
    }
    if(filters.q) {
      const q=filters.q.toLowerCase()
      const matches=accounts.filter(a=>`${accountLabel(a)} ${a.id}`.toLowerCase().includes(q)).map(a=>a.id)
      // LOCATE binds user input as a value, not a LIKE pattern or interpolated SQL.
      const contains=value=>expression(fn('LOCATE',q,fn('LOWER',value)),{[Op.gt]:0})
      const terms=[contains(col('requestId'))]
      if(matches.length)terms.push({actorId:{[Op.in]:matches}})
      if(Number.isSafeInteger(readPositiveId(filters.q)))terms.push({entityId:Number(filters.q)},{actorId:Number(filters.q)})
      for(const [type,key] of [['meeting','subject'],['diary','subject'],['SchoolAnnouncement','title'],...Object.entries(modules).filter(([t,d])=>t!=='Student'&&own(d[1],'name')).map(([t])=>[t,'name'])]) {
        terms.push({entityType:type,[Op.or]:['before','after'].map(field=>contains(fn('JSON_UNQUOTE',fn('JSON_EXTRACT',col(field),`$.${key}`))))})
      }
      where[Op.and]=[{[Op.or]:terms}]
    }
    const attributes=['id','actorId','entityType','entityId','action','before','after','reason','occurredAt','requestId']
    const result=await AuditLog.findAndCountAll({where,attributes,raw:true,offset,limit,order:[['occurredAt','DESC'],['id','DESC']]})
    const [types,actionRows]=await Promise.all(['entityType','action'].map(key=>AuditLog.findAll({attributes:[key],group:[key],raw:true,order:[[key,'ASC']]})))
    return {count:result.count,rows:result.rows.map(r=>presentAudit(r,people)),accounts:accounts.map(a=>({value:String(a.id),label:people.get(a.id)})),types:types.map(r=>({value:r.entityType,label:definition(r.entityType)[0]})),actions:actionRows.map(r=>({value:r.action,label:actionLabel(r.action)}))}
  }
  return {list}
}
module.exports={parseFilters,presentAudit,createAuditQueryService}
