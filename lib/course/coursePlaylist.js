/**
 * 网课选集解析引擎（同时支持方案 A + 方案 B）
 * - 方案 A（一课多篇）：文章库中多篇 Published 文章填相同 course_id，自动按课序/标题序号/日期组成系列课程目录；
 * - 方案 B（单页多视频）：文章的 video_block_id 填入「🎬 课程视频库（私有）」里的私有子页面 ID，
 *   或以多行/逗号填写多个视频块 ID，服务端自动解析为该页内的多节选集列表（支持标题中标记「试看」）。
 *
 * 安全红线：所有 videoBlockId 仅保留在服务端内存与接口内部解析，绝不下发前端。
 */
import BLOG from '@/blog.config'
import { getNotionClient } from '@/lib/member/notion'
import { resolvePostDatabaseId } from '@/lib/db/notion/postDatabaseResolver'
import { canWatchCourse, normalizeIncludedLevel } from './entitlement'

// 进程内短时缓存，减少拖动进度条与页面频繁刷新时的重复 Notion API 请求
const PLAYLIST_CACHE_TTL_MS = 60 * 1000
const SERIES_CACHE_TTL_MS = 60 * 1000

const UUID_EXTRACT_PATTERN =
  /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})|([a-f0-9]{32})/i

/**
 * 从纯 ID 或 Notion 块/页面复制链接中提取标准 36 位带连字符 UUID
 * @param {string} raw
 * @returns {string}
 */
export function extractNotionId(raw) {
  const str = String(raw || '').trim()
  if (!str) return ''
  // 若是带 # 锚点的 Notion 块链接，优先取 # 后面的块 ID，避免误取前面页面 ID
  const hashIdx = str.lastIndexOf('#')
  const target = hashIdx >= 0 ? str.slice(hashIdx + 1) : str
  const match = target.match(UUID_EXTRACT_PATTERN) || str.match(UUID_EXTRACT_PATTERN)
  if (!match) return ''
  const hex = (match[1] || match[2]).replace(/-/g, '').toLowerCase()
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * 判断节次标题或标注是否包含免费试看标记
 * @param {string} text
 * @returns {boolean}
 */
export function isTrialLabel(text) {
  return /(试看|试听|免费试看|free\s*preview|\btrial\b)/i.test(String(text || ''))
}

/**
 * 从节次标题中提取自然排序序号（例如：第1节、第02讲、01.、1、、L3、EP05）
 * 提取失败返回 null
 * @param {string} title
 * @returns {number|null}
 */
export function extractLessonNumber(title) {
  const str = String(title || '').trim()
  if (!str) return null
  const patterns = [
    /第\s*0*(\d+)\s*[节课讲章回集]/,
    /(?:^|[\s【\[(（])(?:lesson|ep|ch|l|p)\s*0*(\d+)(?:[\s】\])）.、:：_-]|$)/i,
    /^[^\d\u4e00-\u9fa5a-zA-Z]*0*(\d+)\s*[.、:：)）_-]/
  ]
  for (const re of patterns) {
    const m = str.match(re)
    if (m && m[1]) return Number(m[1])
  }
  return null
}

/**
 * 解析 video_block_id 单元格配置：
 * - 支持单个块 ID / 私有子页面 ID / 复制链接
 * - 支持多行或逗号分隔的多个视频块（可选「节次标题|视频块ID」格式）
 * @param {string} rawValue
 * @returns {Array<{videoBlockId: string, title: string, trial: boolean}>}
 */
export function parseVideoSpec(rawValue) {
  const raw = String(rawValue || '').trim()
  if (!raw) return []

  // 按换行、分号或英文逗号拆分多个配置项
  const segments = raw
    .split(/[\r\n;,，]+/)
    .map(s => s.trim())
    .filter(Boolean)

  const items = []
  for (const seg of segments) {
    let customTitle = ''
    let idPart = seg
    const pipeIdx = seg.lastIndexOf('|')
    if (pipeIdx > 0) {
      customTitle = seg.slice(0, pipeIdx).trim()
      idPart = seg.slice(pipeIdx + 1).trim()
    }
    const id = extractNotionId(idPart)
    if (!id) continue
    items.push({
      videoBlockId: id,
      title: customTitle,
      trial: isTrialLabel(customTitle)
    })
  }
  return items
}

/**
 * 提取 Notion 块内富文本纯文本
 * @param {Array} richText
 * @returns {string}
 */
function readRichText(richText) {
  if (!Array.isArray(richText)) return ''
  return richText.map(t => t?.plain_text || '').join('').trim()
}

/**
 * 方案 B 核心解析器：从私有视频子页面的子块列表中按顺序提取全部原生上传视频块，
 * 自动关联视频块自带 caption 或紧邻其上方的标题/说明段落作为节次名称，并识别试看标记。
 * @param {Array} blocks Notion blocks.children.list 返回的块数组
 * @param {string} [fallbackPrefix='第']
 * @returns {Array<{index: number, videoBlockId: string, title: string, trial: boolean}>}
 */
export function extractPlaylistFromChildBlocks(blocks = []) {
  const lessons = []
  let pendingTitle = ''

  for (const block of blocks || []) {
    if (!block || block.archived || block.in_trash) continue
    const type = block.type

    if (
      type === 'heading_1' ||
      type === 'heading_2' ||
      type === 'heading_3' ||
      type === 'callout' ||
      type === 'bulleted_list_item' ||
      type === 'numbered_list_item' ||
      type === 'paragraph'
    ) {
      const txt = readRichText(block[type]?.rich_text)
      // 段落限制在合理标题长度内，避免把长段说明文字误当视频标题
      if (txt && (type !== 'paragraph' || txt.length <= 100)) {
        pendingTitle = txt
      }
      continue
    }

    if (type === 'video') {
      const isUploadedFile = block.video?.type === 'file' && Boolean(block.video?.file?.url)
      if (!isUploadedFile) continue
      const caption = readRichText(block.video?.caption)
      const index = lessons.length
      const title = caption || pendingTitle || `第 ${index + 1} 节`
      lessons.push({
        index,
        videoBlockId: block.id,
        title,
        trial: isTrialLabel(caption) || isTrialLabel(pendingTitle)
      })
      pendingTitle = ''
    }
  }

  return lessons
}

/**
 * 分页拉取某个 Notion 页面/块下的全部子块
 * @param {object} client
 * @param {string} blockId
 * @returns {Promise<Array>}
 */
async function listAllChildBlocks(client, blockId) {
  const all = []
  let cursor
  do {
    const res = await client.blocks.children.list({
      block_id: blockId,
      page_size: 100,
      ...(cursor ? { start_cursor: cursor } : {})
    })
    all.push(...(res.results || []))
    cursor = res.has_more ? res.next_cursor : null
  } while (cursor)
  return all
}

function getPlaylistCache() {
  if (!global.__coursePlaylistCache) {
    global.__coursePlaylistCache = new Map()
  }
  return global.__coursePlaylistCache
}

function getSeriesCache() {
  if (!global.__courseSeriesCache) {
    global.__courseSeriesCache = new Map()
  }
  return global.__courseSeriesCache
}

/**
 * 清空课程选集服务端内存缓存（测试或手动刷新使用）
 */
export function clearCoursePlaylistCache() {
  global.__coursePlaylistCache?.clear?.()
  global.__courseSeriesCache?.clear?.()
}

/**
 * 服务端解析某篇课程文章内部的视频列表（自动兼容单视频、多行视频 ID、方案 B 私有子页面）
 * @param {object} course getCourseConfigByPostId 返回的课程配置
 * @param {object} [clientOverride] 可选 Notion 客户端（单测注入）
 * @returns {Promise<{mode: 'none'|'single'|'multi_id'|'private_page', lessons: Array<{index: number, videoBlockId: string, title: string, trial: boolean}>}>}
 */
export async function resolveCoursePlaylist(course, clientOverride) {
  if (!course?.videoBlockId) {
    return { mode: 'none', lessons: [] }
  }

  const parsed = parseVideoSpec(course.videoBlockId)
  if (parsed.length === 0) {
    return { mode: 'none', lessons: [] }
  }

  // 情况 1：video_block_id 单元格中直接写了多个视频块 ID（换行/逗号分隔）
  if (parsed.length > 1) {
    return {
      mode: 'multi_id',
      lessons: parsed.map((item, idx) => ({
        index: idx,
        videoBlockId: item.videoBlockId,
        title: item.title || `第 ${idx + 1} 节`,
        trial: Boolean(course.trial || item.trial)
      }))
    }
  }

  const single = parsed[0]
  const cacheKey = `${course.postId || ''}:${single.videoBlockId}`
  const cache = getPlaylistCache()
  const cached = cache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value
  }

  const client = clientOverride || getNotionClient()
  if (!client) {
    return {
      mode: 'single',
      lessons: [
        {
          index: 0,
          videoBlockId: single.videoBlockId,
          title: single.title || course.title || '课程视频',
          trial: Boolean(course.trial || single.trial)
        }
      ]
    }
  }

  let result = null
  try {
    const block = await client.blocks.retrieve({ block_id: single.videoBlockId })
    if (block?.type === 'video') {
      const caption = readRichText(block.video?.caption)
      result = {
        mode: 'single',
        lessons: [
          {
            index: 0,
            videoBlockId: block.id,
            title: single.title || caption || course.title || '课程视频',
            trial: Boolean(course.trial || single.trial || isTrialLabel(caption))
          }
        ]
      }
    } else if (block?.type === 'child_page' || block?.type === 'page' || block?.has_children) {
      // 方案 B：绑定的是私有视频库子页面，自动扫描其子块生成选集播放列表
      const childBlocks = await listAllChildBlocks(client, single.videoBlockId)
      const lessons = extractPlaylistFromChildBlocks(childBlocks).map(item => ({
        ...item,
        trial: Boolean(course.trial || item.trial)
      }))
      result = {
        mode: 'private_page',
        lessons
      }
    }
  } catch (err) {
    // 兜底：部分 Notion 页面作为顶级 page 调 blocks.retrieve 失败时直接尝试拉取其子块
    try {
      const childBlocks = await listAllChildBlocks(client, single.videoBlockId)
      const lessons = extractPlaylistFromChildBlocks(childBlocks).map(item => ({
        ...item,
        trial: Boolean(course.trial || item.trial)
      }))
      if (lessons.length > 0) {
        result = { mode: 'private_page', lessons }
      }
    } catch (childErr) {
      console.warn('[CoursePlaylist] 解析视频块/私有子页面失败:', err.message)
    }
  }

  if (!result) {
    result = {
      mode: 'single',
      lessons: [
        {
          index: 0,
          videoBlockId: single.videoBlockId,
          title: single.title || course.title || '课程视频',
          trial: Boolean(course.trial || single.trial)
        }
      ]
    }
  }

  cache.set(cacheKey, {
    value: result,
    expiresAt: Date.now() + PLAYLIST_CACHE_TTL_MS
  })
  return result
}

/**
 * 脱敏选集列表并按节次逐一计算播放权限（严禁把 videoBlockId 下发前端）
 * @param {Array} lessons
 * @param {{member: object|null, course: object, grants: Array}} ctx
 * @returns {Array<{index: number, title: string, trial: boolean, allowed: boolean, reason: string}>}
 */
export function buildClientPlaylist(lessons = [], { member, course, grants }) {
  return (lessons || []).map((lesson, idx) => {
    const effectiveTrial = Boolean(course?.trial || lesson.trial)
    const decision = canWatchCourse({
      member,
      course: { ...course, trial: effectiveTrial },
      grants
    })
    return {
      index: Number.isInteger(lesson.index) ? lesson.index : idx,
      title: lesson.title || `第 ${idx + 1} 节`,
      trial: effectiveTrial,
      allowed: decision.allowed,
      reason: decision.reason
    }
  })
}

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

function extractPropText(prop) {
  if (!prop) return ''
  switch (prop.type) {
    case 'title':
      return readRichText(prop.title)
    case 'rich_text':
      return readRichText(prop.rich_text)
    case 'select':
      return prop.select?.name?.trim() || ''
    case 'status':
      return prop.status?.name?.trim() || ''
    case 'number':
      return prop.number === null || prop.number === undefined ? '' : String(prop.number)
    case 'checkbox':
      return prop.checkbox ? 'true' : ''
    case 'date':
      return prop.date?.start || ''
    default:
      return ''
  }
}

/**
 * 拼接文章前台访问 URL（遵循站点的 POST_URL_PREFIX 配置）
 * @param {string} slug
 * @param {string} postId
 * @returns {string}
 */
export function buildCoursePostUrl(slug, postId) {
  const cleanSlug = String(slug || '').replace(/^\/+|\/+$/g, '').trim()
  const prefix = String(BLOG?.POST_URL_PREFIX || 'article').replace(/^\/+|\/+$/g, '').trim()
  const rawSlug = cleanSlug || String(postId || '').trim()
  if (!rawSlug) return '/'
  if (!prefix || rawSlug.startsWith(`${prefix}/`)) {
    return `/${rawSlug}`
  }
  return `/${prefix}/${rawSlug}`
}

/**
 * 按课序字段 -> 标题提取序号 -> 发布日期/创建时间 排序同系列课程
 * @param {Array} items
 * @returns {Array}
 */
export function sortCourseLessons(items = []) {
  return [...items].sort((a, b) => {
    const aHasOrder = a.lessonOrder !== null && a.lessonOrder !== undefined
    const bHasOrder = b.lessonOrder !== null && b.lessonOrder !== undefined
    if (aHasOrder && bHasOrder && a.lessonOrder !== b.lessonOrder) {
      return a.lessonOrder - b.lessonOrder
    }
    if (aHasOrder !== bHasOrder) return aHasOrder ? -1 : 1

    const aNum = extractLessonNumber(a.title)
    const bNum = extractLessonNumber(b.title)
    if (aNum !== null && bNum !== null && aNum !== bNum) {
      return aNum - bNum
    }
    if (aNum !== null && bNum === null) return -1
    if (aNum === null && bNum !== null) return 1

    const aTime = String(a.date || a.createdAt || '')
    const bTime = String(b.date || b.createdAt || '')
    if (aTime !== bTime) return aTime.localeCompare(bTime)
    return String(a.title || '').localeCompare(String(b.title || ''))
  })
}

/**
 * 方案 A 核心：查询文章数据库中同 course_id 的全部已发布课程文章，按节次排序生成系列目录
 * 严禁返回 video_block_id。
 * @param {string} courseId
 * @param {string} currentPostId
 * @param {object} [clientOverride]
 * @returns {Promise<Array>}
 */
export async function getCourseSeriesLessons(courseId, currentPostId, clientOverride) {
  const cleanCourseId = String(courseId || '').trim()
  if (!cleanCourseId) return []

  const cache = getSeriesCache()
  const cached = cache.get(cleanCourseId)
  let baseList = null

  if (cached && cached.expiresAt > Date.now()) {
    baseList = cached.value
  } else {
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
    const slugKey = findPropKey(schema, ['slug', 'Slug'])
    const statusKey = findPropKey(schema, ['status', 'Status', '状态'])
    const trialKey = findPropKey(schema, ['trial', '试看'])
    const videoKey = findPropKey(schema, ['video_block_id', 'VideoBlockId', '视频块ID'])
    const orderKey = findPropKey(schema, ['lesson_order', 'LessonOrder', 'sort', '排序', '课序'])
    const dateKey = findPropKey(schema, ['date', 'Date', '发布日期'])
    const levelKey = findPropKey(schema, ['included_level', 'IncludedLevel', '会员免费'])

    const filter =
      schema[courseIdKey]?.type === 'rich_text'
        ? { property: courseIdKey, rich_text: { equals: cleanCourseId } }
        : undefined

    const pages = []
    let cursor
    do {
      const res = await client.databases.query({
        database_id: postDbId,
        ...(filter ? { filter } : {}),
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {})
      })
      pages.push(...(res.results || []))
      cursor = res.has_more ? res.next_cursor : null
    } while (cursor)

    const matched = []
    for (const page of pages) {
      const props = page.properties || {}
      const pageCourseId = extractPropText(props[courseIdKey])
      if (pageCourseId !== cleanCourseId) continue

      const status = statusKey ? extractPropText(props[statusKey]) : 'Published'
      if (status && status.toLowerCase() !== 'published') continue

      const title = (titleKey ? extractPropText(props[titleKey]) : '') || '未命名课时'
      const slug = slugKey ? extractPropText(props[slugKey]) : ''
      const trialRaw = trialKey ? extractPropText(props[trialKey]) : ''
      const trial = /^(true|yes|试看|免费)$/i.test(trialRaw)
      const hasVideo = Boolean(videoKey ? extractPropText(props[videoKey]) : '')
      const orderText = orderKey ? extractPropText(props[orderKey]) : ''
      const lessonOrder =
        orderText !== '' && Number.isFinite(Number(orderText)) ? Number(orderText) : null
      const date = dateKey ? extractPropText(props[dateKey]) : ''
      const includedLevel = normalizeIncludedLevel(levelKey ? extractPropText(props[levelKey]) : '')

      matched.push({
        postId: page.id,
        slug,
        title,
        url: buildCoursePostUrl(slug, page.id),
        trial,
        hasVideo,
        lessonOrder,
        date,
        createdAt: page.created_time || '',
        includedLevel
      })
    }

    baseList = sortCourseLessons(matched)
    cache.set(cleanCourseId, {
      value: baseList,
      expiresAt: Date.now() + SERIES_CACHE_TTL_MS
    })
  }

  return baseList.map((item, idx) => ({
    index: idx,
    postId: item.postId,
    title: item.title,
    url: item.url,
    trial: item.trial,
    hasVideo: item.hasVideo,
    isCurrent: item.postId === currentPostId,
    includedLevel: item.includedLevel
  }))
}

/**
 * 为前台课程中心 /courses 聚合全站所有已发布系列课程卡片（兼容方案 A 与方案 B）
 * 仅使用已通过 normalizeCourseProperties 脱敏的公开文章列表，绝不含 video_block_id。
 * @param {Array} posts
 * @returns {Array}
 */
export function aggregateCourseCatalog(posts = []) {
  const groups = new Map()
  for (const post of posts || []) {
    const courseId = String(post?.course_id || '').trim()
    if (!courseId) continue
    if (!groups.has(courseId)) {
      groups.set(courseId, [])
    }
    groups.get(courseId).push(post)
  }

  const catalog = []
  for (const [courseId, rawItems] of groups.entries()) {
    const sorted = sortCourseLessons(
      rawItems.map(p => ({
        ...p,
        lessonOrder:
          p.lesson_order !== undefined && p.lesson_order !== null && p.lesson_order !== '' && Number.isFinite(Number(p.lesson_order))
            ? Number(p.lesson_order)
            : null,
        date: p.publishDay || p.date?.start_date || ''
      }))
    )

    const first = sorted[0]
    const includedLevel =
      sorted.find(p => p.included_level)?.included_level || null
    const coursePrice = sorted.find(p => p.course_price)?.course_price || ''
    const pageCover = sorted.find(p => p.pageCoverThumbnail || p.pageCover)
    const coverUrl = pageCover?.pageCoverThumbnail || pageCover?.pageCover || ''

    catalog.push({
      courseId,
      title: first?.title || courseId,
      summary: first?.summary || '',
      coverUrl,
      lessonCount: sorted.length,
      includedLevel,
      coursePrice,
      hasTrial: sorted.some(p => Boolean(p.trial)),
      hasProtectedVideo: sorted.some(p => Boolean(p.has_protected_video)),
      firstLessonUrl: first?.href || buildCoursePostUrl(first?.slug, first?.id),
      updatedAt: first?.publishDay || '',
      lessons: sorted.slice(0, 6).map((p, idx) => ({
        index: idx,
        id: p.id,
        title: p.title || `第 ${idx + 1} 节`,
        url: p.href || buildCoursePostUrl(p.slug, p.id),
        trial: Boolean(p.trial)
      }))
    })
  }

  return catalog.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
}
