const test=require('node:test'),assert=require('node:assert/strict')
const {DatabaseSync}=require('node:sqlite')
const {categorySql,population,readMakeupSummary}=require('../services/makeupReadRules')

// Execute the exact shared SQL expression against a small in-memory relational fixture.
// SQLite is a portable logical check, not the production MySQL/Sequelize integration test.
test('compensation categories are exclusive, filtered before pagination and scoped to the student',async()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec(`CREATE TABLE Attends(id INTEGER PRIMARY KEY, StudentId INTEGER, CalendarId INTEGER, status TEXT, version INTEGER);
  CREATE TABLE Calendars(id INTEGER PRIMARY KEY, status TEXT, sessionKind TEXT, startAt TEXT, endAt TEXT);
  CREATE TABLE MakeupLessons(id INTEGER PRIMARY KEY, AttendId INTEGER UNIQUE, state TEXT, unexcusedApproved INTEGER);
  CREATE TABLE TuitionBillItems(id INTEGER PRIMARY KEY, ActiveLeaveAttendId INTEGER);
  CREATE TABLE TuitionLeaveReviews(id INTEGER PRIMARY KEY, AttendId INTEGER, decision TEXT, attendVersion INTEGER);
  INSERT INTO Calendars VALUES (1,'completed','regular','2026-01-01','2026-01-02'),(2,'scheduled','regular','2026-01-01','2026-01-02'),(3,'cancelled','regular','2026-01-01','2026-01-02'),(4,'completed','standalone_makeup','2026-01-01','2026-01-02'),(5,'completed','regular',NULL,NULL);`)
  const add=db.prepare('INSERT INTO Attends VALUES (?,?,?,?,?)')
  for(let id=1;id<=20;id++)add.run(id,id===20?9:8,id===10?2:id===11?3:id===12?4:id===13?5:1,id===14||id===15?'present':id===16||id===17?'absent':'excused',2)
  db.exec(`INSERT INTO MakeupLessons VALUES (1,3,'pending',0),(2,4,'scheduled',0),(3,5,'completed',0),(4,6,'closed',0),(5,7,'pending',0),(6,8,'closed',0),(7,9,'unknown',0),(8,14,'scheduled',0),(9,16,'scheduled',0),(10,17,'scheduled',1);
  INSERT INTO TuitionBillItems VALUES (1,2),(2,7),(3,8);
  INSERT INTO TuitionLeaveReviews VALUES (1,18,'approved',2),(2,19,'approved',2),(3,19,'rejected',2),(4,1,'approved',1);`)
  const expected={unreviewed:2,pending:1,scheduled:2,completed:1,closed:1,credit:3,awaiting:1,review:7}
  const query=async(sql,{replacements})=>[db.prepare(sql.replace(':studentId','$studentId')).all(...(Object.keys(replacements).length?[{$studentId:replacements.studentId}]:[]))]
  const student=await readMakeupSummary({query},8)
  // Id 15 is a present student without a makeup and is not part of the population.
  assert.deepEqual(student,expected)
  assert.equal((await readMakeupSummary({query})).unreviewed,3)
  const from='FROM Attends AS `Attend` JOIN Calendars AS `Calendar` ON `Calendar`.id=`Attend`.CalendarId LEFT JOIN MakeupLessons AS `MakeupLesson` ON `MakeupLesson`.AttendId=`Attend`.id'
  const page=db.prepare(`SELECT \`Attend\`.id AS id ${from} WHERE ${population} AND \`Attend\`.StudentId=8 AND (${categorySql})='credit' ORDER BY \`Attend\`.id DESC LIMIT 1 OFFSET 1`).all()
  assert.deepEqual(page.map(r=>r.id),[8])
 }finally{db.close()}
})
