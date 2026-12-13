/**
 * 课程授权库 / 兑换码库 Notion 数据层
 * 复用现有 Notion 集成（getNotionClient），数据库 ID 优先环境变量，
 * 其次自动探测（标题匹配），最后在挂载页面下自动建库（与会员库同模式）。
 *
 * 环境变量：
 * - NOTION_COURSE_GRANTS_DATABASE_ID 课程授权库
 * - NOTION_COURSE_CODES_DATABASE_ID  课程兑换码库
 * 两个库都必须 Connect 到现有集成，且不要 Publish to web / 公开分享。
 */
const crypto = require('crypto')
import { getNotionClient } from '@/lib/member/notion'
import { resolveMountPageId } from '@/lib/plugins/notionCommentsResolver'
import { redeemWithStore } from './entitlement'

const GRANTS_SCHEMA = {
  Username: { title: {} },
  CourseId: { rich_text: {} },
  Source: { rich_text: {} },
  ExpireDate: { date: {} },
  Status: {
    select: {
      options: [
        { name: 'Active', color: 'green' },
        { name: 'Revoked', color: 'red' }
      ]
    }
  },
  Remark: { rich_text: {} }
}

const CODES_SCHEMA = {
  Code: { title: {} },
  CourseId: { rich_text: {} },
  Days: { number: {} },
  Status: {
    select: {
      options: [
        { name: 'Unused', color: 'blue' },
        { name: 'Used', color: 'gray' },
        { name: 'Revoked', color: 'red' }
      ]
    }
  },
  UsedBy: { rich_text: {} },
  UsedAt: { date: {} },
  Remark: { rich_text: {} }
}

function findPropertyKey(properties, candidates) {
  if (!properties) return null
  const propKeys = Object.keys(properties)
  for (const candidate of candidates) {
    if (properties[candidate]) return candidate
    const matched = propKeys.find(k => k.toLowerCase() === candidate.toLowerCase())
    if (matched) return matched
  }
  return null
}

function extractValue(property) {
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
    case 'date':
      return property.date?.start || null
    case 'number':
      return property.number ?? null
    case 'checkbox':
      return property.checkbox ?? false
    default:
      return null
  }
}

function buildProperty(schemaProps, key, value) {
  if (!key || value === undefined || value === null || value === '') return null
  const type = schemaProps?.[key]?.type
  switch (type) {
    case 'title':
      return { title: [{ text: { content: String(value) } }] }
    case 'rich_text':
      return { rich_text: [{ text: { content: String(value) } }] }
    case 'select':
      return { select: { name: String(value) } }
    case 'status':
      return { status: { name: String(value) } }
    case 'date':
      return { date: { start: String(value).split('T')[0] } }
    case 'number':
      return { number: Number(value) || 0 }
    case 'checkbox':
      return { checkbox: Boolean(value) }
    default:
      return { rich_text: [{ text: { content: String(value) } }] }
  }
}

async function resolveCourseDatabaseId(client, kind) {
  const isGrants = kind === 'grants'
  const envId = isGrants
    ? process.env.NOTION_COURSE_GRANTS_DATABASE_ID
    : process.env.NOTION_COURSE_CODES_DATABASE_ID
  if (envId && envId.trim()) return envId.trim()

  const cacheKey = isGrants ? '__notionCourseGrantsDatabaseId' : '__notionCourseCodesDatabaseId'
  if (global[cacheKey]) return global[cacheKey]
  if (!client) return null

  const titlePattern = isGrants ? /(课程授权|CourseGrants|Course Grants)/i : /(课程兑换码|CourseCodes|Course Codes)/i
  const requiredProps = isGrants ? ['Username', 'CourseId'] : ['Code', 'CourseId']

  try {
    const searchRes = await client.search({
      filter: { value: 'database', property: 'object' },
      page_size: 100
    })
    const target = (searchRes.results || []).find(db => {
      const title = db.title?.[0]?.plain_text || ''
      const props = db.properties || {}
      return (
        titlePattern.test(title) &&
        requiredProps.every(name => findPropertyKey(props, [name]))
      )
    })
    if (target?.id) {
      global[cacheKey] = target.id
      return target.id
    }
  } catch (err) {
    console.warn(`[CourseNotion] 自动探测${isGrants ? '授权' : '兑换码'}库异常:`, err.message)
  }

  // 自动建库（挂载页面下，与会员库同模式）
  try {
    const cleanRootPageId = (process.env.NOTION_PAGE_ID || '').replace(/-/g, '').trim()
    if (!cleanRootPageId || !client.databases?.create) return null
    const parentId = (await resolveMountPageId(client, cleanRootPageId)) || cleanRootPageId
    const newDb = await client.databases.create({
      parent: { page_id: parentId },
      title: [
        {
          type: 'text',
          text: { content: isGrants ? '🎓 课程授权库 (CourseGrants)' : '🎟️ 课程兑换码库 (CourseCodes)' }
        }
      ],
      properties: isGrants ? GRANTS_SCHEMA : CODES_SCHEMA
    })
    if (newDb?.id) {
      global[cacheKey] = newDb.id
      console.log(`[CourseNotion] 已自动创建${isGrants ? '课程授权库' : '课程兑换码库'}: ${newDb.id}，建议填入环境变量固定。`)
      return newDb.id
    }
  } catch (err) {
    console.warn(`[CourseNotion] 自动创建${isGrants ? '授权' : '兑换码'}库失败:`, err.message)
  }
  return null
}

async function getDbContext(kind) {
  const client = getNotionClient()
  if (!client) throw new Error('未配置 Notion 集成 Token（NOTION_ACCESS_TOKEN）')
  const databaseId = await resolveCourseDatabaseId(client, kind)
  if (!databaseId) {
    throw new Error(
      kind === 'grants'
        ? '未找到课程授权库，请设置 NOTION_COURSE_GRANTS_DATABASE_ID 并将该库 Connect 到集成'
        : '未找到课程兑换码库，请设置 NOTION_COURSE_CODES_DATABASE_ID 并将该库 Connect 到集成'
    )
  }
  const db = await client.databases.retrieve({ database_id: databaseId })
  return { client, databaseId, schema: db.properties || {} }
}

function parseGrantPage(page) {
  const props = page.properties || {}
  const get = candidates => {
    const key = findPropertyKey(props, candidates)
    return key ? extractValue(props[key]) : null
  }
  return {
    id: page.id,
    username: get(['Username', 'username', '账号', '用户名']) || '',
    courseId: get(['CourseId', 'course_id', '课程ID', '课程']) || '',
    source: get(['Source', 'source', '来源']) || '',
    expireDate: get(['ExpireDate', 'expire_date', '到期时间', '有效期']),
    status: get(['Status', 'status', '状态']) || 'Active',
    remark: get(['Remark', 'remark', '备注']) || '',
    createdAt: page.created_time
  }
}

function parseCodePage(page) {
  const props = page.properties || {}
  const get = candidates => {
    const key = findPropertyKey(props, candidates)
    return key ? extractValue(props[key]) : null
  }
  return {
    id: page.id,
    code: (get(['Code', 'code', '兑换码']) || '').toUpperCase(),
    courseId: get(['CourseId', 'course_id', '课程ID', '课程']) || '',
    days: get(['Days', 'days', '有效天数']) ?? 0,
    status: get(['Status', 'status', '状态']) || 'Unused',
    usedBy: get(['UsedBy', 'used_by', '核销账号']) || '',
    usedAt: get(['UsedAt', 'used_at', '核销时间']),
    remark: get(['Remark', 'remark', '备注']) || '',
    createdAt: page.created_time
  }
}

async function queryAll(client, databaseId, filter) {
  const results = []
  let cursor
  do {
    const res = await client.databases.query({
      database_id: databaseId,
      ...(filter ? { filter } : {}),
      page_size: 100,
      ...(cursor ? { start_cursor: cursor } : {})
    })
    results.push(...(res.results || []))
    cursor = res.has_more ? res.next_cursor : null
  } while (cursor)
  return results
}

export async function findGrants(username, courseId) {
  const { client, databaseId, schema } = await getDbContext('grants')
  const usernameKey = findPropertyKey(schema, ['Username', 'username', '账号', '用户名']) || 'Username'
  const pages = await queryAll(client, databaseId, {
    property: usernameKey,
    title: { equals: String(username).trim() }
  })
  return pages
    .map(parseGrantPage)
    .filter(g => !courseId || g.courseId === courseId)
}

export async function listGrants({ username, courseId } = {}) {
  const { client, databaseId } = await getDbContext('grants')
  const pages = await queryAll(client, databaseId)
  return pages
    .map(parseGrantPage)
    .filter(g => (!username || g.username === username) && (!courseId || g.courseId === courseId))
}

export async function createGrant({ username, courseId, source = '手动授权', expireDate = null, remark = '' }) {
  const { client, databaseId, schema } = await getDbContext('grants')
  const fields = {
    Username: username,
    CourseId: courseId,
    Source: source,
    ExpireDate: expireDate,
    Status: 'Active',
    Remark: remark
  }
  const properties = {}
  Object.entries(fields).forEach(([name, value]) => {
    const key = findPropertyKey(schema, [name]) || name
    const built = buildProperty(schema, key, value)
    if (built) properties[key] = built
  })
  const page = await client.pages.create({ parent: { database_id: databaseId }, properties })
  return parseGrantPage(page)
}

export async function revokeGrant(grantId) {
  const { client, schema } = await getDbContext('grants')
  const statusKey = findPropertyKey(schema, ['Status', 'status', '状态']) || 'Status'
  const built = buildProperty(schema, statusKey, 'Revoked')
  await client.pages.update({ page_id: grantId, properties: { [statusKey]: built } })
  return { id: grantId, status: 'Revoked' }
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export function generateCourseCode() {
  const group = () =>
    Array.from({ length: 4 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('')
  return `TK-${group()}-${group()}-${group()}`
}

export async function createCourseCodes({ courseId, count = 1, days = 0, remark = '' }) {
  const { client, databaseId, schema } = await getDbContext('codes')
  const total = Math.min(Math.max(parseInt(count, 10) || 1, 1), 100)
  const created = []
  for (let i = 0; i < total; i++) {
    const code = generateCourseCode()
    const fields = {
      Code: code,
      CourseId: courseId,
      Days: Number(days) || 0,
      Status: 'Unused',
      Remark: remark
    }
    const properties = {}
    Object.entries(fields).forEach(([name, value]) => {
      const key = findPropertyKey(schema, [name]) || name
      const built = buildProperty(schema, key, value)
      if (built) properties[key] = built
    })
    const page = await client.pages.create({ parent: { database_id: databaseId }, properties })
    created.push(parseCodePage(page))
  }
  return created
}

export async function listCourseCodes({ courseId, status } = {}) {
  const { client, databaseId } = await getDbContext('codes')
  const pages = await queryAll(client, databaseId)
  return pages
    .map(parseCodePage)
    .filter(c => (!courseId || c.courseId === courseId) && (!status || c.status === status))
}

export async function revokeCourseCode(codeId) {
  const { client, schema } = await getDbContext('codes')
  const statusKey = findPropertyKey(schema, ['Status', 'status', '状态']) || 'Status'
  const built = buildProperty(schema, statusKey, 'Revoked')
  await client.pages.update({ page_id: codeId, properties: { [statusKey]: built } })
  return { id: codeId, status: 'Revoked' }
}

async function findCodeRecord(code) {
  const { client, databaseId, schema } = await getDbContext('codes')
  const codeKey = findPropertyKey(schema, ['Code', 'code', '兑换码']) || 'Code'
  const pages = await queryAll(client, databaseId, {
    property: codeKey,
    title: { equals: String(code).trim().toUpperCase() }
  })
  return pages.length ? parseCodePage(pages[0]) : null
}

async function updateCodeFields(record, fields) {
  const { client, schema } = await getDbContext('codes')
  const properties = {}
  Object.entries(fields).forEach(([name, value]) => {
    const key = findPropertyKey(schema, [name]) || name
    const built = buildProperty(schema, key, value)
    if (built) properties[key] = built
  })
  await client.pages.update({ page_id: record.id, properties })
}

// 进程内兑换锁，降低同一兑换码并发核销概率（Notion 无事务，跨实例仍有小概率竞态）
const redeemLocks = new Set()

export async function redeemCourseCode({ code, username }) {
  const cleanCode = String(code || '').trim().toUpperCase()
  if (redeemLocks.has(cleanCode)) {
    return { success: false, error: '兑换处理中，请稍后再试' }
  }
  redeemLocks.add(cleanCode)
  try {
    const store = {
      findCode: findCodeRecord,
      findGrants,
      createGrant,
      markCodeUsed: (record, usedBy) =>
        updateCodeFields(record, {
          Status: 'Used',
          UsedBy: usedBy,
          UsedAt: new Date().toISOString().split('T')[0]
        }),
      revertCodeUsed: record => updateCodeFields(record, { Status: 'Unused' })
    }
    return await redeemWithStore(store, { code: cleanCode, username })
  } finally {
    redeemLocks.delete(cleanCode)
  }
}
