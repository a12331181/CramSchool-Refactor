// Student note limit is Unicode code points. Browser maxlength counts UTF-16 units.
const MAX_STUDENT_NOTE_LENGTH = 2000
// Up to four UTF-8 bytes per Unicode code point, including emoji.
const MAX_PROFILE_MULTIPART_FIELD_BYTES = 8192
module.exports = { MAX_STUDENT_NOTE_LENGTH, MAX_PROFILE_MULTIPART_FIELD_BYTES }
