/**
 * 课程文章属性规范化（展示字段下发前端，video_block_id 绝不下发）
 *
 * 文章数据库新增属性：
 * - course_id      文本：系列课唯一标识，同一系列每节课填相同值
 * - included_level 单选：无 / VIP / SVIP（会员免费范围）
 * - course_price   文本或数字：售价展示
 * - trial          勾选：试看课
 * - video_block_id 文本：私有视频库视频块 ID，仅服务端使用
 */
import { normalizeIncludedLevel } from './entitlement'

function toText(value) {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) {
    return value
      .map(item => (Array.isArray(item) ? item[0] : item?.name ?? item))
      .filter(Boolean)
      .join('')
      .trim()
  }
  return String(value).trim()
}

function toBool(value) {
  if (value === true) return true
  const text = toText(value).toLowerCase()
  return ['true', 'yes', '1', '试看', '免费'].includes(text)
}

/**
 * 就地规范化 properties 对象：
 * - 输出 course_id / included_level / course_price / trial / has_protected_video
 * - 删除 video_block_id，避免进入页面 props / __NEXT_DATA__
 */
export function normalizeCourseProperties(properties) {
  if (!properties || typeof properties !== 'object') return properties

  const courseId = toText(properties.course_id)
  const hasVideoBlock = Boolean(toText(properties.video_block_id))

  properties.course_id = courseId || ''
  properties.included_level = normalizeIncludedLevel(properties.included_level)
  properties.course_price = toText(properties.course_price)
  properties.trial = toBool(properties.trial)
  properties.has_protected_video = Boolean(courseId && hasVideoBlock)

  delete properties.video_block_id
  return properties
}

/**
 * 从 blockMap 中清除所有块 properties 里的 video_block_id，
 * 防止文章页 block 数据泄漏私有视频块 ID。
 */
export function scrubVideoBlockIdFromBlockMap(blockMap) {
  if (!blockMap) return blockMap
  // blockMap 里 properties 以 schema 键（如 ~caM）为键而非属性名，
  // 必须先从 collection schema 找出 video_block_id 对应的键再删除，
  // 否则原始 blockMap 会把私有视频块 ID 泄漏到页面 props。
  const schemaKeys = new Set(['video_block_id'])
  const collections = blockMap.collection || {}
  Object.values(collections).forEach(entry => {
    const schema = (entry?.value || entry)?.schema || {}
    Object.entries(schema).forEach(([key, def]) => {
      if (def?.name === 'video_block_id') {
        schemaKeys.add(key)
        delete schema[key]
      }
    })
  })
  const blocks = blockMap.block || {}
  Object.values(blocks).forEach(entry => {
    const value = entry?.value || entry
    if (value?.properties) {
      schemaKeys.forEach(key => delete value.properties[key])
    }
  })
  return blockMap
}
