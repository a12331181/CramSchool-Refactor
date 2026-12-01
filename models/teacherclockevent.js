module.exports = (sequelize, D) => sequelize.define('TeacherClockEvent', {
  TeacherId: { type: D.INTEGER, allowNull: false }, actorId: { type: D.INTEGER, allowNull: false },
  workDate: { type: D.DATEONLY, allowNull: false }, kind: { type: D.ENUM('clock_in', 'break_start', 'break_end', 'clock_out'), allowNull: false },
  occurredAt: { type: D.DATE(3), allowNull: false }, requestKey: { type: D.CHAR(36), allowNull: false },
  flags: { type: D.JSON, allowNull: false }
}, { timestamps: false, tableName: 'TeacherClockEvents', indexes: [{ unique: true, fields: ['TeacherId', 'requestKey'] }] })
