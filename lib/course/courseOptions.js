/**
 * 后台课程管理下拉选项数据层
 * 聚合文章数据库中的全部系列课程（按 course_id 去重）与会员数据库中的全部学员账号，
 * 仅供后台 /admin/courses 表单下拉选择与关键词搜索使用，绝不返回密码或 video_block_id。
 */
import { getNotionClient, listMembers } from '@/lib/member/notion'
import { normalizeMemberLevel } from '@/lib/member/auth'
import { resolvePostDatabaseId } from '@/lib/db/notion/postDatabaseResolver'
import { normalizeIncludedLevel } from './entitlement'
import { listCourseCodes, listGrants } from './notionCourse'

/**
 * 大小写不敏感查找属性键名
 * @param {object} properties
 * @param {string[]} candidates
 * @returns {string|null}
 */
function findPropKey(properties, candidates) {
  if (!properties || typeof properties !== 'object') return null
  const keys = Object.keys(properties)
  for (const candidate of candidates) {
    if (properties[candidate]) return candidate
    const matched = keys.find(k => k.toLowerCase() === candidate.toLowerCase())
    if (matched) return matched
  }
  return null
}

/**
 * 提取 Notion 官方 API 属性纯文本值
 * @param {object} property
 * @returns {string}
 */
function extractText(property) {
  if (!property) return ''
  switch (property.type) {
    case 'title':
      return property.title?.map(t => t.plain_text).join('').trim() || ''
    case 'rich_text':
      return property.rich_text?.map(t => t.plain_text).join('').trim() || ''
    case 'select':
      return property.select?.name?.trim() || ''
    case 'status':
      return property.status?.name?.trim() || ''
    case 'multi_select':
      return property.multi_select?.map(s => s.name).join(', ').trim() || ''
    case 'number':
      return property.number === null || property.number === undefined ? '' : String(property.number)
    case 'formula': {
      const val = property.formula?.string ?? property.formula?.number
      return val === null || val === undefined ? '' : String(val).trim()
    }
    default:
      return ''
  }
}

/**
 * 从文章数据库查询所有配置了 course_id 的课程并按 course_id 聚合去重
 * 注意：严格只读取展示与筛选字段，绝不返回 video_block_id
 * @param {object} [clientOverride] 可选自定义 Notion 客户端（便于单测注入）
 * @returns {Promise<Array>}
 */
export async function listCoursesFromNotion(clientOverride) {
  const client = clientOverride || getNotionClient()
  if (!client) return []

  const rawRootId = (process.env.NOTION_PAGE_ID || '').split(',')[0].replace(/-/g, '').trim()
  const postDbId = await resolvePostDatabaseId(client, rawRootId)
  if (!postDbId) return []

  const db = await client.databases.retrieve({ database_id: postDbId })
  const schema = db?.properties || {}

  const courseIdKey = findPropKey(schema, ['course_id', 'CourseId', '课程ID'])
  if (!courseIdKey) return []

  const titleKey = findPropKey(schema, ['title', 'Title', '标题', 'Name'])
  const includedLevelKey = findPropKey(schema, ['included_level', 'IncludedLevel', '会员免费'])
  const priceKey = findPropKey(schema, ['course_price', 'CoursePrice', '售价', '价格'])
  const statusKey = findPropKey(schema, ['status', 'Status', '状态'])

  // 若 course_id 为富文本列，直接在 Notion 侧过滤非空记录以减少扫描量
  const queryFilter =
    schema[courseIdKey]?.type === 'rich_text'
      ? { property: courseIdKey, rich_text: { is_not_empty: true } }
      : undefined

  const pages = []
  let cursor
  do {
    const res = await client.databases.query({
      database_id: postDbId,
      ...(queryFilter ? { filter: queryFilter } : {}),
      page_size: 100,
      ...(cursor ? { start_cursor: cursor } : {})
    })
    pages.push(...(res.results || []))
    cursor = res.has_more ? res.next_cursor : null
  } while (cursor)

  const courseMap = new Map()
  for (const page of pages) {
    const props = page.properties || {}
    const courseId = extractText(props[courseIdKey])
    if (!courseId) continue

    const title = titleKey ? extractText(props[titleKey]) : ''
    const includedLevel = normalizeIncludedLevel(
      includedLevelKey ? extractText(props[includedLevelKey]) : ''
    )
    const coursePrice = priceKey ? extractText(props[priceKey]) : ''
    const status = statusKey ? extractText(props[statusKey]) : ''

    if (!courseMap.has(courseId)) {
      courseMap.set(courseId, {
        courseId,
        title: title || courseId,
        titles: title ? [title] : [],
        lessonCount: 1,
        includedLevel,
        coursePrice,
        statuses: status ? [status] : []
      })
    } else {
      const existing = courseMap.get(courseId)
      existing.lessonCount += 1
      if (title && !existing.titles.includes(title)) {
        existing.titles.push(title)
        if (existing.title === courseId) existing.title = title
      }
      if (!existing.includedLevel && includedLevel) existing.includedLevel = includedLevel
      if (!existing.coursePrice && coursePrice) existing.coursePrice = coursePrice
      if (status && !existing.statuses.includes(status)) existing.statuses.push(status)
    }
  }

  return Array.from(courseMap.values()).sort((a, b) => a.courseId.localeCompare(b.courseId))
}

/**
 * 合并来自文章库、兑换码库与授权库的全部候选课程 ID，避免预售或历史课程漏项
 * @param {Array} notionCourses
 * @param {Array} codes
 * @param {Array} grants
 * @returns {Array}
 */
export function mergeCourseCandidates(notionCourses = [], codes = [], grants = []) {
  const map = new Map()
  for (const c of notionCourses) {
    if (c?.courseId) map.set(c.courseId, { ...c })
  }
  const extraIds = [
    ...(codes || []).map(c => c?.courseId),
    ...(grants || []).map(g => g?.courseId)
  ]
  for (const rawId of extraIds) {
    const courseId = String(rawId || '').trim()
    if (!courseId || map.has(courseId)) continue
    map.set(courseId, {
      courseId,
      title: '历史授权/兑换码记录（文章库暂未关联）',
      titles: [],
      lessonCount: 0,
      includedLevel: null,
      coursePrice: '',
      statuses: []
    })
  }
  return Array.from(map.values()).sort((a, b) => a.courseId.localeCompare(b.courseId))
}

/**
 * 获取管理后台 /admin/courses 所需的完整脱敏下拉选项（已有课程 + 已有学员账号）
 * @returns {Promise<{courses: Array, members: Array}>}
 */
export async function listAdminCourseOptions() {
  const [notionCourses, rawMembers, codes, grants] = await Promise.all([
    listCoursesFromNotion().catch(err => {
      console.warn('[CourseOptions] 拉取文章库课程列表失败:', err.message)
      return []
    }),
    listMembers().catch(err => {
      console.warn('[CourseOptions] 拉取会员/学员列表失败:', err.message)
      return []
    }),
    listCourseCodes().catch(() => []),
    listGrants().catch(() => [])
  ])

  const courses = mergeCourseCandidates(notionCourses, codes, grants)

  // 严格脱敏：仅返回账号名、规范化等级、状态与到期日，绝不返回密码或敏感字段
  const memberMap = new Map()
  for (const m of rawMembers || []) {
    const username = String(m?.username || '').trim()
    if (!username || memberMap.has(username)) continue
    memberMap.set(username, {
      username,
      level: normalizeMemberLevel(m.level),
      status: m.status || 'Active',
      expireDate: m.expireDate || null
    })
  }
  const members = Array.from(memberMap.values()).sort((a, b) =>
    a.username.localeCompare(b.username)
  )

  return { courses, members }
}
