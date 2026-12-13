/**
 * 课程独立授权判定（纯逻辑，无 IO，便于单元测试）
 *
 * 规则（Terry 2026-12-14 确认）：
 * - 课程单独收费，不归 VIP/SVIP 专区管；
 * - 部分课程可授权给 VIP/SVIP 会员免费观看（included_level）；
 * - 未授权给会员的课程，任何人（含 VIP/SVIP）都必须单独购买授权；
 * - 单独授权绑定站内账号，按系列课 course_id 生效；
 * - 试看课（trial）免费播放。
 */
import { hasAccessLevel, isMemberExpired, normalizeMemberLevel } from '@/lib/member/auth'

/**
 * 规范化 included_level：无 / 空 / 未知 -> null；VIP / SVIP 保留。
 */
export function normalizeIncludedLevel(value) {
  const raw = Array.isArray(value) ? value[0] : value
  const norm = String(raw || '').trim().toUpperCase()
  if (norm === 'SVIP' || norm === '高级会员' || norm === '尊享会员') return 'SVIP'
  if (norm === 'VIP' || norm === '普通会员') return 'VIP'
  return null
}

function isActiveStatus(status) {
  if (!status) return true
  return /^(active|有效|正常|已授权)$/i.test(String(status).trim())
}

function isGrantActive(grant, now) {
  if (!grant || !isActiveStatus(grant.status)) return false
  if (grant.expireDate && new Date(grant.expireDate).getTime() < now) return false
  return true
}

/**
 * 判断某账号是否可观看某课程。
 * @param {object} input
 * @param {object|null} input.member 服务端回查的会员记录 { username, level, status, expireDate }，未登录为 null
 * @param {object} input.course 课程配置 { courseId, includedLevel, trial }
 * @param {Array} input.grants 该账号对该 course_id 的全部授权记录
 * @param {number} [input.now] 当前时间戳（测试注入）
 * @returns {{ allowed: boolean, reason: string }}
 * reason: trial | grant | member_included | not_logged_in | account_disabled |
 *         grant_expired | member_expired | no_entitlement | not_course
 */
export function canWatchCourse({ member, course, grants = [], now = Date.now() } = {}) {
  if (!course || !course.courseId) {
    return { allowed: false, reason: 'not_course' }
  }

  // 试看课免费播放（仍走受保护播放器与短时令牌）
  if (course.trial) {
    return { allowed: true, reason: 'trial' }
  }

  if (!member || !member.username) {
    return { allowed: false, reason: 'not_logged_in' }
  }

  if (member.status && !/^(active|有效|正常)$/i.test(String(member.status).trim())) {
    return { allowed: false, reason: 'account_disabled' }
  }

  const courseGrants = (grants || []).filter(
    g => g && String(g.courseId || '').trim() === String(course.courseId).trim()
  )
  if (courseGrants.some(g => isGrantActive(g, now))) {
    return { allowed: true, reason: 'grant' }
  }

  const includedLevel = normalizeIncludedLevel(course.includedLevel)
  if (includedLevel) {
    const memberExpired = Boolean(member.expireDate && isMemberExpired(member.expireDate))
    if (!memberExpired && hasAccessLevel(normalizeMemberLevel(member.level), includedLevel)) {
      return { allowed: true, reason: 'member_included' }
    }
    if (memberExpired && hasAccessLevel(normalizeMemberLevel(member.level), includedLevel)) {
      return { allowed: false, reason: 'member_expired' }
    }
  }

  if (courseGrants.length > 0) {
    return { allowed: false, reason: 'grant_expired' }
  }

  return { allowed: false, reason: 'no_entitlement' }
}

/**
 * 一次性兑换码核销（store 注入，便于测试与替换存储实现）。
 * store 需提供：
 * - findCode(code) -> { id, code, courseId, days, status, usedBy } | null
 * - markCodeUsed(codeRecord, username) -> Promise<void>（失败抛错）
 * - revertCodeUsed(codeRecord) -> Promise<void>
 * - createGrant({ username, courseId, source, expireDate, remark }) -> grant
 * - findGrants(username, courseId) -> grants[]
 *
 * 顺序：先标记核销再写授权，写授权失败则回滚核销，避免学员付费后码被吞。
 */
export async function redeemWithStore(store, { code, username, now = Date.now() } = {}) {
  const cleanCode = String(code || '').trim().toUpperCase()
  if (!cleanCode) {
    return { success: false, error: '请输入课程兑换码' }
  }
  if (!username) {
    return { success: false, error: '请先登录账号再兑换' }
  }

  const record = await store.findCode(cleanCode)
  if (!record) {
    return { success: false, error: '兑换码无效，请核对后再试' }
  }
  const status = String(record.status || '').trim()
  if (record.usedBy || /^(used|已核销|已使用)$/i.test(status)) {
    return { success: false, error: '该兑换码已被使用' }
  }
  if (/^(revoked|disabled|已作废|作废)$/i.test(status)) {
    return { success: false, error: '该兑换码已作废，请联系管理员' }
  }
  if (!record.courseId) {
    return { success: false, error: '兑换码未绑定课程，请联系管理员' }
  }

  // 已有有效授权时不重复核销，避免浪费兑换码
  const existing = await store.findGrants(username, record.courseId)
  if ((existing || []).some(g => isGrantActive(g, now))) {
    return { success: false, error: '你已拥有该课程授权，无需重复兑换', alreadyGranted: true }
  }

  await store.markCodeUsed(record, username)

  const days = Number(record.days) || 0
  const expireDate =
    days > 0 ? new Date(now + days * 24 * 60 * 60 * 1000).toISOString().split('T')[0] : null

  try {
    const grant = await store.createGrant({
      username,
      courseId: record.courseId,
      source: '兑换码',
      expireDate,
      remark: `兑换码 ${cleanCode}`
    })
    return { success: true, courseId: record.courseId, expireDate, grant }
  } catch (err) {
    try {
      await store.revertCodeUsed(record)
    } catch (revertErr) {
      console.error('[CourseRedeem] 授权写入失败且兑换码回滚失败:', revertErr.message)
    }
    throw err
  }
}
