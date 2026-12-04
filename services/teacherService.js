// 讀寫教師資料，查詢授課清單及尚待補填的個人欄位。

const { Teacher, User, AuditLog, SalaryAgreement, TeacherWorkPolicy, sequelize } = require('../models')
const { Op, Transaction } = require('sequelize')
const { createAccountLifecycleService } = require('./accountLifecycleService')
const lifecycle = createAccountLifecycleService({ Teacher, User, AuditLog, sequelize, Op, Transaction })

const { TEACHER_PROFILE_FIELDS } = require('../constants/profileOptions')
const TEACHER_STATUS = require('../constants/teacherStatus')

function getTeacherAccountInclude() {
  return { model: User, attributes: ['userNo'], required: false }
}

async function getActiveTeachersPage({ limit, offset }) {
  const { rows, count } = await Teacher.findAndCountAll({
    attributes: ['name', 'phone', 'UserId'],
    where: {
      status: TEACHER_STATUS.ACTIVE
    },
    include: [{
      model: User,
      attributes: ['email', 'userNo']
    }],
    order: [['id', 'ASC']],
    limit,
    offset
  })

  return { teachers: rows.map(teacher => teacher.toJSON()), count }
}

async function getTeachersPage({ page, pageSize, status, q = '', payKind = '', workMode = '' }) {
  const { metadata, present, matchingIds } = require('./employeeDirectoryMetadata')
  const today = require('../utils/date').getTaipeiDate()
  async function readMetadata(ids) {
    const where = { effectiveOn: { [Op.lte]: today }, ...(ids && { TeacherId: { [Op.in]: ids } }) }
    const [agreements, policies] = await Promise.all([
      SalaryAgreement.findAll({ where, raw: true, attributes: ['TeacherId','scope','kind','effectiveOn','isActive'] }),
      TeacherWorkPolicy.findAll({ where, raw: true, attributes: ['TeacherId','mode','effectiveOn'] })
    ])
    return metadata(agreements, policies, today)
  }
  const where = {}

  if (status !== undefined) {
    where.status = status
  }

  let meta = null
  if (payKind || workMode) {
    meta = await readMetadata(null)
    where.id = { [Op.in]: matchingIds(meta, payKind, workMode) }
  }
  if (q) where[Op.or] = [{ name: { [Op.substring]: q } }, { '$User.userNo$': { [Op.substring]: q } }]
  const result = await Teacher.findAndCountAll({
    attributes: [
      'id', 'name', 'sex', 'education', 'school', 'status'
    ],
    where,
    include: [getTeacherAccountInclude()],
    order: [
      ['status', 'ASC'],
      ['id', 'ASC']
    ],
    limit: pageSize,
    offset: (page - 1) * pageSize,
    raw: true,
    nest: true
  })
  if (!meta) meta = result.rows.length ? await readMetadata(result.rows.map(r=>r.id)) : new Map()
  return { count: result.count, rows: result.rows.map(row=>({ ...row, ...present(meta.get(row.id)) })) }
}

async function getTeacherDetails(teacherId) {
  const teacher = await Teacher.findByPk(teacherId, {
    attributes: [
      'id',
      'name',
      'sex',
      'birth',
      'phone',
      'address',
      'education',
      'school',
      'image',
      'status',
      'UserId'
    ],
    include: [{
      model: User,
      attributes: ['email', 'userNo']
    }]
  })

  if (!teacher) {
    return null
  }

  return teacher.toJSON()
}

async function updateTeacher(teacherId, teacherData, { actorId, reason } = {}) {
  if (!Object.values(TEACHER_STATUS).includes(teacherData.status)) {
    return {
      updated: false,
      reason: 'INVALID_STATUS'
    }
  }

  const editableFields = [...TEACHER_PROFILE_FIELDS, 'status']

  const updates = {}

  for (const field of editableFields) {
    if (teacherData[field] !== undefined) {
      updates[field] = teacherData[field]
    }
  }

  const result = await lifecycle.updateTeacher({ actorId, teacherId, updates, reason })
  return { updated: result.ok, reason: result.code }
}

async function getIncompleteProfileFields(userId) {
  const labels = { name: '姓名', birth: '生日', phone: '聯絡電話', address: '地址', education: '學歷', school: '學校' }
  const profile = await Teacher.findOne({ where: { UserId: userId }, attributes: Object.keys(labels), raw: true })
  if (!profile) return []
  return Object.keys(labels).filter(key => !String(profile[key] ?? '').trim()).map(key => labels[key])
}

module.exports = {
  getIncompleteProfileFields,
  getTeacherAccountInclude,
  getActiveTeachersPage,
  getTeachersPage,
  getTeacherDetails,
  updateTeacher
}
