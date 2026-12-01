const test=require('node:test')
const assert=require('node:assert/strict')
const {prepareStandalone}=require('../services/standaloneMakeupRules')
const {isStandaloneMakeup,sessionContent}=require('../utils/sessionKind')
const {parseTaipeiDateTime:at}=require('../utils/date')
const Op=Object.fromEntries(['in','or','lt','gt','lte','between'].map(k=>[k,Symbol(k)]))
const tx={LOCK:{UPDATE:'UPDATE'}}
const now=at('2030-12-01T10:00')
const basis={actorId:1,attendId:5,attendVersion:2,version:0,reason:'已核對'}
const input={teacherId:7,classroomId:8,startAt:'2030-12-01T14:00',endAt:'2030-12-01T15:00',content:'分數補課'}
function fixture({teacher=1,room=true,conflicts=[],leaves=[],policies=[{id:5,effectiveOn:'2030-11-01',mode:'teaching_only'}],shifts=[]}={}){
 const models={sequelize:{options:{timezone:'+00:00'}},Teacher:{findByPk:async(id,o)=>{assert.equal(o.transaction,tx);return{status:teacher}}},Classroom:{findByPk:async()=>({id:8,isActive:room})},Calendar:{findAll:async q=>{assert.deepEqual(q.where[Op.or],[{CourseId:3},{TeacherId:7},{ClassroomId:8}]);assert.equal(q.where.startAt[Op.lt].toISOString(),at(input.endAt).toISOString());assert.equal(q.where.endAt[Op.gt].toISOString(),at(input.startAt).toISOString());assert.equal(q.transaction,tx);return conflicts}},TeacherLeaveRequest:{findAll:async()=>leaves},TeacherWorkPolicy:{findAll:async()=>policies},TeacherShift:{findAll:async()=>shifts}}
 return (data=input,b=basis)=>prepareStandalone(models,Op,3,data,tx,now,b)
}
test('standalone session migration defaults historical records to regular, refuses destructive undo and unexpected schema',async()=>{
 const m=require('../migrations/20261126011800-add-session-kind'),calls=[]
 const q={sequelize:{options:{timezone:'+00:00'}},describeTable:async()=>({}),addColumn:async(...args)=>calls.push(args)}
 await m.up(q,{ENUM:(...args)=>args});assert.deepEqual(calls,[['Calendars','sessionKind',{type:['regular','standalone_makeup'],allowNull:false,defaultValue:'regular'}]])
 q.describeTable=async()=>({sessionKind:{type:"ENUM('regular','standalone_makeup')",allowNull:false,defaultValue:'regular'}});await m.up(q,{});assert.equal(calls.length,1)
 q.describeTable=async()=>({sessionKind:{type:'VARCHAR(20)',allowNull:false,defaultValue:'regular'}});await assert.rejects(m.up(q,{}),/Unexpected/);await assert.rejects(m.down(),/preserve/)
})
test('standalone creation validates duration, future time, active resources and hard half-open conflicts',async()=>{
 const result=await fixture()();assert.equal(result.data.CourseId,3);assert.equal(result.data.sessionKind,'standalone_makeup');assert.equal(result.data.version,0);assert.equal(result.data.status,'scheduled');assert.equal(sessionContent(result.data),'獨立免費補課 · 分數補課');assert.equal(isStandaloneMakeup({sessionKind:'regular'}),false)
 for(const opts of [{teacher:3},{room:false},{conflicts:[{}]}])assert.equal(await fixture(opts)(),null)
 for(const data of [{...input,endAt:'2030-12-01T15:15'},{...input,startAt:'2030-12-01T09:00',endAt:'2030-12-01T10:00'},{...input,classroomId:null},{...input,content:''}])assert.equal(await fixture()(data),null)
})
test('workforce reminders bind exact current evidence and source version; approved leave cannot be overridden',async()=>{
 const create=fixture({policies:[]});const warning=await create();assert.equal(warning.requiresConfirmation,true);assert.equal(warning.warnings[0].code,'POLICY_UNKNOWN')
 assert.ok((await create({...input,conflictKey:warning.key})).data)
 assert.equal((await create({...input,conflictKey:warning.key},{...basis,attendVersion:3})).requiresConfirmation,true)
 const leave={id:2,version:1,status:'pending',startAt:at('2030-12-01T13:00'),endAt:at('2030-12-01T15:00')}
 const changed=fixture({policies:[],leaves:[leave]});assert.equal((await changed({...input,conflictKey:warning.key})).requiresConfirmation,true)
 assert.equal(await fixture({leaves:[{...leave,status:'approved'}]})({...input,conflictKey:warning.key}),null)
})
