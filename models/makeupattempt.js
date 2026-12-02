module.exports = (sequelize, S) => sequelize.define('MakeupAttempt', {
  MakeupLessonId: { type: S.INTEGER, allowNull: false }, CalendarId: { type: S.INTEGER, allowNull: false }, StudentId: { type: S.INTEGER, allowNull: false },
  resolutionVersion: { type: S.INTEGER, allowNull: true },
  assignmentVersion: { type: S.INTEGER, allowNull: false }, attendVersion: { type: S.INTEGER, allowNull: false }, calendarVersion: { type: S.INTEGER, allowNull: false },
  provenance: { type: S.ENUM('assignment','legacy_current'), allowNull: false }, state: { type: S.ENUM('assigned','cancelled','completed','missed'), allowNull: false },
  activeMarker: S.INTEGER, attendanceStatus: S.ENUM('present','excused','absent'), attendanceReason: S.STRING(255),
  recordedBy: S.INTEGER, recordedAt: S.DATE(3), version: { type: S.INTEGER, allowNull: false, defaultValue: 0 }
})
