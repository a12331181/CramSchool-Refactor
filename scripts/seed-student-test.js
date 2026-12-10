'use strict'
// Synthetic, disposable test DB only. Never delete existing rows or forge issued snapshots.
const { randomBytes } = require('node:crypto')
const { getEnvironment,getDatabaseConfig,getMysqlCompatibilityFlags } = require('../config/runtime')
const { assertSeedAllowed } = require('../utils/seedSafety')
const plan = require('../tests/fixtures/student-data')
const { ensureEmpty } = require('./student-fixture-preflight')
const DB = 'cram_school_test'
const LOCK = 'cramschool:student-fixture:v1'
const label = key => `${plan.TAG}-${key}`
const email = key => `${label(key).toLowerCase()}@example.invalid`
const dayStart = day => new Date(`${day}T00:00:00+08:00`)
const lastDay = month => new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10)
const nextDay = day => new Date(Date.parse(`${day}T00:00:00Z`)+86400000).toISOString().slice(0,10)
function expect(ok, code) { if (!ok) throw new Error(code) }
function safeCode(value) { return typeof value==='string' && /^[A-Z][A-Z0-9_]{1,100}$/.test(value) ? value : 'UNCLASSIFIED' }
function guard(env=process.env) {
  assertSeedAllowed(env)
  expect(getEnvironment(env)==='test' && env.NODE_ENV==='test' && env.CRAMSCHOOL_ENV==='test','TEST_ONLY')
  expect(env.DB_NAME===DB && env.DB_USER===DB && env.CRAMSCHOOL_SEED_DB===DB,'TEST_IDENTITY_REQUIRED')
  expect(['localhost','127.0.0.1','::1'].includes(env.DB_HOST),'LOCAL_DB_REQUIRED')
  expect((env.GOOGLE_CALENDAR_SYNC??'0')==='0','CALENDAR_SYNC_MUST_BE_DISABLED')
  expect(getDatabaseConfig(env).timezone==='+00:00','UTC_REQUIRED')
}
async function main() {
  guard()
  const config=getDatabaseConfig()
  const mysql=require('mysql2/promise')
  const { sequelize,User,Teacher,Student,Classroom,CoursePrefix,Course,Enrollment,Calendar,Attend,TuitionBill }=require('../models')
  const { allocateStudentNo,allocateCourseNo }=require('../services/referenceNumberService')
  const { getStudentTuitionPreview }=require('../services/tuitionPricingService')
  const { buildDraftCourseFeeItems }=require('../services/tuitionDraftRules')
  const { getIssuedCourseFees,excludeIssuedCourseFees }=require('../services/tuitionCourseChargeService')
  async function pricing(studentId,billingMonth,transaction) {
    const preview=await getStudentTuitionPreview({studentId,billingMonth},transaction)
    if(!preview.ok) return preview
    const issued=await getIssuedCourseFees({studentId,billingMonth},transaction)
    return buildDraftCourseFeeItems(excludeIssuedCourseFees(preview,issued))
  }
  const { createTuitionBillDraft,issueTuitionBill }=require('../services/tuitionBillService')
  const enrollment=require('../constants/enrollmentStatus')
  const session=require('../constants/courseSessionStatus')
  const attendance=require('../constants/attendStatus')
  const { COURSE_TYPES, MAX_COURSE_PRICE }=require('../constants/courseOptions')
  const schoolCode=require('../constants/schoolCode')
  const lockScheduleWrites=require('../utils/scheduleWriteLock').lockScheduleWrites
  let lockDb, locked=false, stage='identity'
  try {
    lockDb=await mysql.createConnection({host:config.host,port:config.port,user:config.username,password:config.password,database:config.database,flags:getMysqlCompatibilityFlags(),connectTimeout:5000})
    const [[identity]]=await lockDb.query('SELECT DATABASE() AS db, CURRENT_USER() AS account')
    expect(identity.db===DB&&identity.account==='cram_school_test@localhost','ACTUAL_TEST_IDENTITY_REQUIRED')
    const [[lock]]=await lockDb.execute('SELECT GET_LOCK(?, 0) AS acquired',[LOCK])
    expect(Number(lock.acquired)===1,'FIXTURE_ALREADY_RUNNING'); locked=true
    const [[ormIdentity]]=await sequelize.query('SELECT DATABASE() AS db, CURRENT_USER() AS account')
    expect(ormIdentity.db===DB&&ormIdentity.account===identity.account,'ORM_IDENTITY_MISMATCH')
    console.log('PASS: isolated database identity and fixture lock')
    stage='existing fixture check'
    const existing=await User.findOne({where:{email:email('ADMIN')},raw:true})
    if(existing) {
      // Never mutate a nonempty database on retry. Check complete expected fixture
      // identities and counts, then let the real read-only acceptance verify behavior.
      const rows=await Student.findAll({order:[['id','ASC']],raw:true})
      expect(rows.length===plan.students.length&&rows.every((r,i)=>r.name===label(plan.students[i].key)&&r.status===plan.students[i].status),'PARTIAL_OR_CHANGED_FIXTURE')
      for(const key of ['A','B']) {
        const id=rows.find(r=>r.name===label(key)).id
        const expected=plan.bills.filter(b=>b.student===key)
        const actual=await TuitionBill.findAll({where:{StudentId:id},raw:true})
        expect(actual.length===expected.length&&expected.every(b=>actual.some(a=>a.billingMonth===b.month&&a.status===(b.issued?'issued':'draft')&&(!b.issued||/^[a-f0-9]{64}$/i.test(a.issuedSnapshotHash||'')))),'PARTIAL_OR_CHANGED_FIXTURE')
        expect(await Attend.count({where:{StudentId:id}})===plan.courses.filter(c=>c.student===key).flatMap(plan.lessons).length,'PARTIAL_OR_CHANGED_FIXTURE')
      }
      console.log('PASS: existing expected fixture; no changes made. Run check-student.')
      return
    }
    stage='foundation preflight'
    expect(typeof enrollment.ACTIVE==='string'&&typeof enrollment.ENDED==='string','ENROLLMENT_STATUS_CONTRACT')
    expect(Date.now()>Date.parse('2026-02-01T00:00:00+08:00'),'FIXTURE_DATES_MUST_BE_HISTORICAL')
    expect(typeof session.COMPLETED==='string'&&typeof attendance.PRESENT==='string','ATTENDANCE_STATUS_CONTRACT')
    expect(/^\d{3}$/.test(String(schoolCode)),'SCHOOL_CODE_CONTRACT')
    const type=plan.monthlyPricingType(COURSE_TYPES,MAX_COURSE_PRICE)
    const hash=await require('bcryptjs').hash(randomBytes(32).toString('hex'),10)
    let ids, actorId
    await sequelize.transaction(async transaction=>{
      const opts={transaction}
      // Same scheduling serialization used by the existing billing service.
      await lockScheduleWrites(sequelize,transaction)
      await ensureEmpty(sequelize,transaction)
      stage='foundation creation'
      const admin=await User.create({id:1,name:label('ADMIN'),email:email('ADMIN'),password:hash,isAdmin:true,isActive:true},opts)
      actorId=admin.id
      const teachers=[]
      for(let i=0;i<2;i++) {
        const u=await User.create({name:label(`USER${i+1}`),email:email(`USER${i+1}`),password:hash,isAdmin:false,isActive:true,userNo:`T2024${schoolCode}${String(i+1).padStart(3,'0')}`},opts)
        teachers.push(await Teacher.create({name:label(`TEACHER${i+1}`),sex:'男',birth:'1990-01-01',education:'大學',status:1,UserId:u.id},opts))
      }
      ids={}
      for(const s of plan.students) {
        const row=await Student.create({studentNo:await allocateStudentNo(transaction),name:label(s.key),sex:'男',birth:'2015-01-01',school:'測試學校',grade:'五年級',status:s.status},opts)
        ids[s.key]=row.id
      }
      const rooms=[]
      for(const name of ['ZA','ZB']) rooms.push(await Classroom.create({name,isActive:true,hasBeenUsed:true},opts))
      expect(!await CoursePrefix.findOne({where:{code:'ZT'},transaction}),'FIXTURE_PREFIX_ALREADY_EXISTS')
      await CoursePrefix.create({code:'ZT',name:label('PREFIX'),isActive:true},opts)
      const created=[]
      for(const spec of plan.courses) {
        const course=await Course.create({courseNo:await allocateCourseNo('ZT',transaction),name:label(spec.key),time:'09:00',type,price:plan.COURSE_PRICE,TeacherId:teachers[spec.teacher].id,isActive:true},opts)
        created.push(course)
        const start=`${spec.months[0]}-01`, end=lastDay(spec.months.at(-1))
        const period=await Enrollment.create({StudentId:ids[spec.student],CourseId:course.id,startsOn:start,startsAt:dayStart(start),endsOn:spec.activeEnrollment?null:nextDay(end),endsAt:spec.activeEnrollment?null:dayStart(nextDay(end)),status:spec.activeEnrollment?enrollment.ACTIVE:enrollment.ENDED},opts)
        for(const day of plan.lessons(spec)) {
          const calendar=await Calendar.create({CourseId:course.id,ClassroomId:rooms[spec.room].id,TeacherId:teachers[spec.teacher].id,sessionKind:'regular',date:day,period:60,isActive:true,startAt:new Date(`${day}T09:00:00+08:00`),endAt:new Date(`${day}T10:00:00+08:00`),status:session.COMPLETED,content:label(spec.key)},opts)
          await Attend.create({CalendarId:calendar.id,StudentId:ids[spec.student],EnrollmentId:period.id,isAttend:true,status:attendance.PRESENT,recordedBy:actorId,version:0},opts)
        }
      }
      stage='pricing preflight'
      for(const bill of plan.bills) {
        const result=await pricing(ids[bill.student],bill.month,transaction)
        const expected=plan.courses.map((c,i)=>({spec:c,id:created[i].id})).filter(c=>c.spec.student===bill.student&&c.spec.months.includes(bill.month)).map(c=>({id:c.id,lessonCount:c.spec.days.length}))
        const failure=plan.monthlyPricingFailure(result,expected,type)
        if(failure) {
          const reviews=[...(result.reviewItems??[]),...(result.items??[]).flatMap(item=>item.sourceSnapshot?.reviewItems??[])].map(item=>safeCode(item.code))
          console.error('PRICING DETAIL:',JSON.stringify({student:bill.student,month:bill.month,type,expectedItemCount:expected.length,actualItemCount:result.items?.length,totalAmount:result.totalAmount,code:safeCode(result.code),reviewCodes:[...new Set(reviews)],failure}))
          throw new Error(`PRICING_PREFLIGHT:${bill.student}:${bill.month}:${failure}`)
        }
      }
      console.log('PASS: all 30 billing months validated by existing pricing rules; type='+JSON.stringify(type))
    })
    console.log('PASS: foundation committed (5 students, 5 courses, 205 attendance rows)')
    stage='billing service'
    for(const spec of plan.bills) {
      const tag=`${spec.student}:${spec.month}`
      const result=await createTuitionBillDraft({studentId:ids[spec.student],billingMonth:spec.month,actorId})
      expect(result.ok&&result.created&&result.bill?.totalAmount>0,`DRAFT_FAILED:${tag}:${safeCode(result.code)}`)
      if(spec.issued) {
        const draft=await TuitionBill.findByPk(result.bill.id,{raw:true})
        const issued=await issueTuitionBill({billId:draft.id,billVersion:draft.version,actorId})
        expect(issued.ok&&issued.changed,`ISSUE_FAILED:${tag}:${safeCode(issued.code)}`)
        const saved=await TuitionBill.findByPk(draft.id,{raw:true})
        expect(saved.status==='issued'&&/^[a-f0-9]{64}$/i.test(saved.issuedSnapshotHash||''),`ISSUED_SNAPSHOT_REQUIRED:${tag}`)
      }
    }
    expect(await TuitionBill.count()===30&&await TuitionBill.count({where:{status:'issued'}})===4,'BILL_COUNT_MISMATCH')
    console.log('SUCCESS: TEST-01 fixture created (30 bills, 4 issued)')
  } catch(error) {
    // Only controlled diagnostics, never SQL parameters, credentials or record contents.
    const code=error?.original?.code||error?.code||error?.message
    console.error('FAIL:',stage,typeof code==='string'&&/^[A-Za-z0-9_:-]{1,160}$/.test(code)?code:error.name)
    console.error('No automatic deletion or reset. If foundation was committed, keep the DB for inspection; rerun will refuse partial data.')
    process.exitCode=1
  } finally {
    if(locked) {try{await lockDb.execute('SELECT RELEASE_LOCK(?)',[LOCK])}catch{process.exitCode=1}}
    if(lockDb) lockDb.destroy()
    await sequelize.close()
  }
}
if(require.main===module) main().catch(error=>{console.error('FAIL:',safeCode(error?.message));process.exitCode=1})
module.exports={guard}
