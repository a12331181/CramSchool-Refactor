const test = require('node:test')
const assert = require('node:assert/strict')
const { canReleaseLeaveCredits, hasDependentLeaveCredits } = require('../services/leaveCreditProtection')
const tx = { LOCK: { UPDATE: 'UPDATE' } }
const credit = { kind:'leave_credit', ActiveLeaveAttendId:3, sourceSnapshot:{ attendId:3, sourceBillId:9 } }
function fixture({ active=true, studentId=5, status='excused', sessionKind='regular', missing=false } = {}) {
  const query = row => async (id, options) => { assert.equal(options.transaction,tx); assert.equal(options.lock,'UPDATE'); return row }
  return { Attend:{findByPk:query(missing?null:{StudentId:studentId,CalendarId:4,status})}, Calendar:{findByPk:query({CourseId:6,sessionKind})}, Course:{findByPk:query({isActive:active})} }
}
test('release requires active original course and consistent original leave source', async()=>{
  assert.equal(await canReleaseLeaveCredits(fixture(),5,[credit],tx),true)
  for (const options of [{active:false},{studentId:6},{status:'present'},{sessionKind:'standalone_makeup'},{missing:true}]) assert.equal(await canReleaseLeaveCredits(fixture(options),5,[credit],tx),false)
  assert.equal(await canReleaseLeaveCredits(fixture(),5,[{...credit,sourceSnapshot:{attendId:4}}],tx),false)
})
test('source void is blocked by active downstream credits or unconfirmed source snapshots', async()=>{
  const Op={ne:Symbol('ne'),in:Symbol('in')}
  for(const [rows,expected] of [[[],false],[[{sourceSnapshot:{sourceBillId:9}}],true],[[{sourceSnapshot:{sourceBillId:10}}],false],[[{sourceSnapshot:null}],true]]) {
    const TuitionBill={}
    const models={TuitionBill,TuitionBillItem:{findAll:async q=>{assert.equal(q.transaction,tx);assert.equal(q.include[0].model,TuitionBill);assert.equal(q.include[0].where.StudentId,5);return rows}}}
    assert.equal(await hasDependentLeaveCredits(models,Op,{id:9,StudentId:5},tx),expected)
  }
})
