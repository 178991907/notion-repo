/**
 * 课程服务端辅助：登录态回查 + 按 postId 解析课程配置
 * 课程配置与 video_block_id 只在服务端从 Notion 读取，绝不信任前端传入。
 */
import { verifyMemberToken } from '@/lib/member/auth'
import { findMemberByUsername, getNotionClient } from '@/lib/member/notion'
import { normalizeIncludedLevel } from './entitlement'

export function getMemberTokenFromRequest(req) {
  const cookies = req.headers.cookie || ''
  const match = cookies.match(/(?:^|;\s*)member_token=([^;]+)/)
  return match ? decodeURIComponent(match[1]) : null
}

/**
 * 校验 Cookie 并回查会员库，返回最新会员记录（等级/状态/到期以库为准）。
 * 未登录或账号不存在返回 null。
 */
export async function getCurrentMember(req) {
  const token = getMemberTokenFromRequest(req)
  if (!token) return null
  const payload = verifyMemberToken(token)
  if (!payload?.username) return null
  const member = await findMemberByUsername(payload.username)
  return member || null
}

function extractOfficialValue(property) {
  if (!property) return null
  switch (property.type) {
    case 'title':
      return property.title?.map(t => t.plain_text).join('').trim() || ''
    case 'rich_text':
      return property.rich_text?.map(t => t.plain_text).join('').trim() || ''
    case 'select':
      return property.select?.name || ''
    case 'status':
      return property.status?.name || ''
    case 'multi_select':
      return property.multi_select?.map(s => s.name).join(',') || ''
    case 'number':
      return property.number ?? null
    case 'checkbox':
      return property.checkbox ?? false
    case 'date':
      return property.date?.start || null
    case 'formula':
      return property.formula?.string ?? property.formula?.number ?? property.formula?.boolean ?? null
    default:
      return null
  }
}

function findProp(props, candidates) {
  const keys = Object.keys(props || {})
  for (const candidate of candidates) {
    if (props[candidate]) return props[candidate]
    const matched = keys.find(k => k.toLowerCase() === candidate.toLowerCase())
    if (matched) return props[matched]
  }
  return null
}

const POST_ID_PATTERN = /^[a-f0-9]{32}$|^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

/**
 * 按文章页面 ID 从 Notion 官方 API 读取课程配置。
 * @returns {Promise<null|{postId, courseId, includedLevel, coursePrice, trial, videoBlockId}>}
 */
export async function getCourseConfigByPostId(postId) {
  const cleanId = String(postId || '').trim()
  if (!POST_ID_PATTERN.test(cleanId)) return null

  const client = getNotionClient()
  if (!client) throw new Error('未配置 Notion 集成 Token（NOTION_ACCESS_TOKEN）')

  let page
  try {
    page = await client.pages.retrieve({ page_id: cleanId })
  } catch (err) {
    console.warn('[CourseConfig] 读取文章页面失败:', err.message)
    return null
  }

  const props = page.properties || {}
  const courseId = String(extractOfficialValue(findProp(props, ['course_id', 'CourseId', '课程ID'])) || '').trim()
  if (!courseId) return null

  const trialRaw = extractOfficialValue(findProp(props, ['trial', '试看']))
  const titleVal = String(extractOfficialValue(findProp(props, ['title', 'Title', '标题', 'Name'])) || '').trim()
  const orderRaw = extractOfficialValue(findProp(props, ['lesson_order', 'LessonOrder', 'sort', '排序', '课序']))
  const lessonOrder =
    orderRaw !== null && orderRaw !== '' && Number.isFinite(Number(orderRaw))
      ? Number(orderRaw)
      : null

  return {
    postId: page.id,
    title: titleVal,
    courseId,
    includedLevel: normalizeIncludedLevel(
      extractOfficialValue(findProp(props, ['included_level', 'IncludedLevel', '会员免费']))
    ),
    coursePrice: String(
      extractOfficialValue(findProp(props, ['course_price', 'CoursePrice', '售价', '价格'])) ?? ''
    ).trim(),
    trial: trialRaw === true || /^(true|yes|试看|免费)$/i.test(String(trialRaw || '').trim()),
    lessonOrder,
    videoBlockId: String(
      extractOfficialValue(findProp(props, ['video_block_id', 'VideoBlockId', '视频块ID'])) || ''
    ).trim()
  }
}
