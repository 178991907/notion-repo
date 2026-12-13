/**
 * Notion 会员与邀请码数据库交互模块
 * 使用 Notion 官方 SDK (@notionhq/client) 实现数据读写
 * 具备属性中英文字段兼容、自动缓存与容错处理
 */
import { Client } from '@notionhq/client'
import { getCache, setCache, delCache, cleanCache as cleanMemCache } from '@/lib/cache/memory_cache'
import { cleanCache as cleanFileCache } from '@/lib/cache/local_file_cache'
import { resolvePostDatabaseId } from '@/lib/db/notion/postDatabaseResolver'
import { resolveMountPageId } from '../plugins/notionCommentsResolver'

// 单例客户端实例
let notionClientInstance = null

/**
 * 获取 Notion 官方 API 客户端
 * @returns {Client|null}
 */
export function getNotionClient() {
  const token = process.env.NOTION_API_TOKEN || process.env.NOTION_ACCESS_TOKEN || process.env.NOTION_TOKEN
  if (!token) {
    return null
  }
  if (!notionClientInstance) {
    notionClientInstance = new Client({ auth: token })
  }
  return notionClientInstance
}

/**
 * 获取会员数据库 ID（优先读取环境变量，其次读取全局探测缓存）
 * @returns {string|null}
 */
export function getMembersDatabaseId() {
  return process.env.NOTION_MEMBERS_DATABASE_ID || global.__notionMembersDatabaseId || null
}

/**
 * 获取邀请码数据库 ID（优先读取环境变量，其次读取全局探测缓存）
 * @returns {string|null}
 */
export function getInvitesDatabaseId() {
  return process.env.NOTION_INVITES_DATABASE_ID || global.__notionInvitesDatabaseId || null
}

/**
 * 智能自动解析并获取会员数据库 ID (Auto-Discovery)
 * 1. 优先读取环境变量 NOTION_MEMBERS_DATABASE_ID
 * 2. 其次读取内存全局缓存 global.__notionMembersDatabaseId
 * 3. 智能探测：挂载页面穿透检索 + 全局检索，自动匹配会员数据库
 * 4. 自动创建：若未找到，全自动在合法挂载页面下创建标准会员数据库
 * @param {Client} client Notion SDK 客户端
 * @returns {Promise<string|null>}
 */
export async function resolveMembersDatabaseId(client) {
  const envId = process.env.NOTION_MEMBERS_DATABASE_ID
  if (envId && envId.trim()) {
    return envId.trim()
  }
  if (global.__notionMembersDatabaseId) {
    return global.__notionMembersDatabaseId
  }
  if (!client) return null

  const cleanRootPageId = (process.env.NOTION_PAGE_ID || '').replace(/-/g, '').trim()

  // 1. 挂载页面毫秒级穿透探测
  let mountPageId = null
  if (cleanRootPageId) {
    try {
      mountPageId = await resolveMountPageId(client, cleanRootPageId)
      if (mountPageId && client.blocks?.children?.list) {
        const blocksRes = await client.blocks.children.list({ block_id: mountPageId })
        const childDbs = (blocksRes.results || []).filter(b => b.type === 'child_database')
        const matched = childDbs.find(b => /(会员|Member)/i.test(b.child_database?.title || ''))
        if (matched && matched.id) {
          console.log(`[MemberNotion] ✅ 挂载页面穿透定位到会员数据库: ${matched.id}`)
          global.__notionMembersDatabaseId = matched.id
          return matched.id
        }
      }
    } catch (e) {
      console.warn('[MemberNotion] 挂载页面穿透探测会员库异常:', e.message)
    }
  }

  // 2. 全局检索探测
  try {
    const searchRes = await client.search({
      filter: { value: 'database', property: 'object' },
      page_size: 100
    })
    const databases = searchRes.results || []

    // 规则 A：标题包含「会员」或「Member」且包含用户名密码相关属性的数据库
    let target = databases.find(db => {
      const title = db.title?.[0]?.plain_text || ''
      const isNameMatched = /(会员|Member)/i.test(title)
      const props = db.properties || {}
      const hasUserProp = !!findPropertyKey(props, ['Username', 'username', '账号', '用户名', 'Title'])
      return isNameMatched && hasUserProp
    })

    // 规则 B：若未找到，匹配属性中同时存在用户名与到期时间的数据库
    if (!target) {
      target = databases.find(db => {
        const props = db.properties || {}
        const hasUserProp = !!findPropertyKey(props, ['Username', 'username', '账号', '用户名'])
        const hasExpireProp = !!findPropertyKey(props, ['ExpireDate', 'expire_date', 'expireDate', '到期时间', '有效期'])
        return hasUserProp && hasExpireProp
      })
    }

    if (target && target.id) {
      console.log(`[MemberNotion] ✅ 成功自动探测并关联会员数据库: ${target.id} (${target.title?.[0]?.plain_text || ''})`)
      global.__notionMembersDatabaseId = target.id
      return target.id
    }
  } catch (err) {
    console.warn('[MemberNotion] 自动探测会员数据库异常:', err.message)
  }

  // 3. 自动建库
  const targetParentPageId = mountPageId || cleanRootPageId
  if (targetParentPageId && client?.databases?.create) {
    const createdId = await autoCreateMembersDatabase(client, targetParentPageId)
    if (createdId) return createdId
  }

  return null
}

/**
 * 全自动在根页面下创建会员数据库
 */
export async function autoCreateMembersDatabase(client, rootPageId) {
  const cleanRootPageId = (rootPageId || process.env.NOTION_PAGE_ID || '').replace(/-/g, '').trim()
  if (!cleanRootPageId || !client?.databases?.create) {
    return null
  }
  try {
    const targetParentId = await resolveMountPageId(client, cleanRootPageId) || cleanRootPageId
    console.log(`[MemberNotion] 🚀 正在挂载页面 ${targetParentId} 下全自动创建会员数据库...`)
    const newDb = await client.databases.create({
      parent: { page_id: targetParentId },
      title: [{ type: 'text', text: { content: '👥 网站会员管理 (Members)' } }],
      properties: {
        Username: { title: {} },
        Password: { rich_text: {} },
        Status: {
          select: {
            options: [
              { name: 'Active', color: 'green' },
              { name: 'Expired', color: 'red' },
              { name: 'Banned', color: 'gray' }
            ]
          }
        },
        Level: {
          select: {
            options: [
              { name: 'VIP', color: 'blue' },
              { name: 'SVIP', color: 'purple' },
              { name: 'Normal', color: 'default' }
            ]
          }
        },
        ExpireDate: { date: {} },
        InviteCode: { rich_text: {} },
        Remark: { rich_text: {} }
      }
    })

    if (newDb && newDb.id) {
      console.log(`[MemberNotion] 🎉 成功全自动创建 Notion 网站会员数据库: ${newDb.id}`)
      global.__notionMembersDatabaseId = newDb.id
      return newDb.id
    }
  } catch (err) {
    global.__lastMembersDbError = err.message || String(err)
    console.warn('[MemberNotion] 自动创建会员数据库异常 (可能由于 Token 权限或页面尚未 Connect):', err.message)
  }
  return null
}

/**
 * 智能自动解析并获取邀请码数据库 ID (Auto-Discovery)
 * 1. 优先读取环境变量 NOTION_INVITES_DATABASE_ID
 * 2. 其次读取内存全局缓存 global.__notionInvitesDatabaseId
 * 3. 智能探测：挂载页面穿透检索 + 全局检索，自动匹配邀请码数据库
 * 4. 自动创建：若未找到，全自动在合法挂载页面下创建标准数据库
 * @param {Client} client Notion SDK 客户端
 * @returns {Promise<string|null>}
 */
export async function resolveInvitesDatabaseId(client) {
  const envId = process.env.NOTION_INVITES_DATABASE_ID
  if (envId && envId.trim()) {
    return envId.trim()
  }
  if (global.__notionInvitesDatabaseId) {
    return global.__notionInvitesDatabaseId
  }
  if (!client) return null

  const cleanRootPageId = (process.env.NOTION_PAGE_ID || '').replace(/-/g, '').trim()

  // 1. 挂载页面毫秒级穿透探测
  let mountPageId = null
  if (cleanRootPageId) {
    try {
      mountPageId = await resolveMountPageId(client, cleanRootPageId)
      if (mountPageId && client.blocks?.children?.list) {
        const blocksRes = await client.blocks.children.list({ block_id: mountPageId })
        const childDbs = (blocksRes.results || []).filter(b => b.type === 'child_database')
        const matched = childDbs.find(b => /(邀请码|Invite)/i.test(b.child_database?.title || ''))
        if (matched && matched.id) {
          console.log(`[MemberNotion] ✅ 挂载页面穿透定位到邀请码数据库: ${matched.id}`)
          global.__notionInvitesDatabaseId = matched.id
          return matched.id
        }
      }
    } catch (e) {
      console.warn('[MemberNotion] 挂载页面穿透探测邀请码库异常:', e.message)
    }
  }

  // 2. 全局检索探测
  try {
    const searchRes = await client.search({
      filter: { value: 'database', property: 'object' },
      page_size: 100
    })
    const databases = searchRes.results || []

    // 规则 A：标题包含「邀请码」或「Invite」的数据库
    let target = databases.find(db => {
      const title = db.title?.[0]?.plain_text || ''
      const isNameMatched = /(邀请码|Invite)/i.test(title)
      const props = db.properties || {}
      const hasCodeProp = !!findPropertyKey(props, ['Code', 'code', '邀请码', 'Title'])
      return isNameMatched && hasCodeProp
    })

    // 规则 B：若未找到，匹配属性包含 Code 且包含使用次数限制相关的数据库
    if (!target) {
      target = databases.find(db => {
        const props = db.properties || {}
        const hasCodeProp = !!findPropertyKey(props, ['Code', 'code', '邀请码'])
        const hasUsageProp = !!findPropertyKey(props, ['MaxUses', 'max_uses', 'UsedCount', 'used_count'])
        return hasCodeProp && hasUsageProp
      })
    }

    if (target && target.id) {
      console.log(`[MemberNotion] ✅ 成功自动探测并关联邀请码数据库: ${target.id} (${target.title?.[0]?.plain_text || ''})`)
      global.__notionInvitesDatabaseId = target.id
      return target.id
    }
  } catch (err) {
    console.warn('[MemberNotion] 自动探测邀请码数据库异常:', err.message)
  }

  // 3. 自动建库
  const targetParentPageId = mountPageId || cleanRootPageId
  if (targetParentPageId && client?.databases?.create) {
    const createdId = await autoCreateInvitesDatabase(client, targetParentPageId)
    if (createdId) return createdId
  }

  return null
}

/**
 * 全自动在根页面下创建邀请码数据库
 */
export async function autoCreateInvitesDatabase(client, rootPageId) {
  const cleanRootPageId = (rootPageId || process.env.NOTION_PAGE_ID || '').replace(/-/g, '').trim()
  if (!cleanRootPageId || !client?.databases?.create) {
    return null
  }
  try {
    const targetParentId = await resolveMountPageId(client, cleanRootPageId) || cleanRootPageId
    console.log(`[MemberNotion] 🚀 正在挂载页面 ${targetParentId} 下全自动创建邀请码数据库...`)
    const newDb = await client.databases.create({
      parent: { page_id: targetParentId },
      title: [{ type: 'text', text: { content: '🎟️ 会员邀请码管理 (InviteCodes)' } }],
      properties: {
        Code: { title: {} },
        Status: {
          select: {
            options: [
              { name: 'Active', color: 'green' },
              { name: 'Used', color: 'gray' },
              { name: 'Disabled', color: 'red' }
            ]
          }
        },
        Level: {
          select: {
            options: [
              { name: 'VIP', color: 'blue' },
              { name: 'SVIP', color: 'purple' },
              { name: 'Normal', color: 'default' }
            ]
          }
        },
        MaxUses: { number: { format: 'number' } },
        UsedCount: { number: { format: 'number' } },
        Days: { number: { format: 'number' } },
        Remark: { rich_text: {} }
      }
    })

    if (newDb && newDb.id) {
      console.log(`[MemberNotion] 🎉 成功全自动创建 Notion 会员邀请码数据库: ${newDb.id}`)
      global.__notionInvitesDatabaseId = newDb.id
      return newDb.id
    }
  } catch (err) {
    global.__lastInvitesDbError = err.message || String(err)
    console.warn('[MemberNotion] 自动创建邀请码数据库异常 (可能由于 Token 权限或页面尚未 Connect):', err.message)
  }
  return null
}

/**
 * 一键初始化会员与邀请码两个数据库
 */
export async function initMemberDatabases() {
  const client = getNotionClient()
  if (!client) {
    throw new Error('未获取到有效的 Notion API Token (NOTION_ACCESS_TOKEN)。请检查 Vercel 环境变量中是否已配置 NOTION_ACCESS_TOKEN，生效环境是否勾选了 Production 与 Preview，并确保已重新部署（Redeploy）。')
  }
  const rootPageId = (process.env.NOTION_PAGE_ID || '').replace(/-/g, '').trim()
  if (!rootPageId) {
    throw new Error('未配置 NOTION_PAGE_ID，无法定位父页面，请在环境变量中配置您的博客主页面 ID。')
  }

  let invitesDbId = await resolveInvitesDatabaseId(client)
  if (!invitesDbId) {
    invitesDbId = await autoCreateInvitesDatabase(client, rootPageId)
  }

  let membersDbId = await resolveMembersDatabaseId(client)
  if (!membersDbId) {
    membersDbId = await autoCreateMembersDatabase(client, rootPageId)
  }

  if (!invitesDbId || !membersDbId) {
    const errorDetail = global.__lastInvitesDbError || global.__lastMembersDbError || ''
    const msg = errorDetail ? ` (${errorDetail})` : ''
    throw new Error(`自动创建数据库受限${msg}。请检查：1. 是否已在 Notion 根页面右上角点击「··· ➔ Connect to / 品 集成」完成授权；2. 该集成是否开启了 Insert Content 权限。`)
  }

  return { invitesDbId, membersDbId }
}

/**
 * 从 properties 字典中查找指定的属性名（支持多候选词、大小写不敏感匹配）
 * @param {object} properties Notion 页面的 properties 对象
 * @param {string[]} candidates 候选键名列表
 * @returns {string|null} 匹配到的真实属性名
 */
function findPropertyKey(properties, candidates) {
  if (!properties) return null
  const propKeys = Object.keys(properties)
  for (const candidate of candidates) {
    // 精确匹配
    if (properties[candidate]) return candidate
    // 大小写不敏感匹配
    const lowerCandidate = candidate.toLowerCase()
    const matched = propKeys.find(k => k.toLowerCase() === lowerCandidate)
    if (matched) return matched
  }
  return null
}

/**
 * 规范化等级名称为 Notion Select 选项的既有写法（Normal / VIP / SVIP），
 * 未知等级按普通学员 Normal 处理，绝不默认提升为 VIP。
 */
function normalizeLevelName(level) {
  const norm = String(level || '').trim().toUpperCase()
  if (norm === 'SVIP' || norm === '高级会员' || norm === '尊享会员') return 'SVIP'
  if (norm === 'VIP' || norm === '普通会员') return 'VIP'
  return 'Normal'
}

/**
 * 安全提取 Notion Property 属性的原始值
 * @param {object} property
 * @returns {*} 纯文本、数字、布尔值或 null
 */
function extractPropertyValue(property) {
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
    case 'email':
      return property.email || ''
    case 'phone_number':
      return property.phone_number || ''
    default:
      return null
  }
}

/**
 * 解析 Notion 会员 Page 对象为标准会员模型
 * @param {object} page
 * @returns {object}
 */
function parseMemberPage(page) {
  const props = page.properties || {}

  const usernameKey = findPropertyKey(props, ['Username', 'username', '账号', '用户名', 'Title'])
  const passwordKey = findPropertyKey(props, ['Password', 'password', '密码'])
  const statusKey = findPropertyKey(props, ['Status', 'status', '状态'])
  const expireDateKey = findPropertyKey(props, ['ExpireDate', 'expire_date', 'expireDate', '到期时间', '有效期'])
  const inviteCodeKey = findPropertyKey(props, ['InviteCode', 'invite_code', 'inviteCode', '邀请码'])
  const remarkKey = findPropertyKey(props, ['Remark', 'remark', '备注'])
  const levelKey = findPropertyKey(props, ['Level', 'level', '会员等级', '等级'])

  return {
    id: page.id,
    username: usernameKey ? extractPropertyValue(props[usernameKey]) : '',
    password: passwordKey ? extractPropertyValue(props[passwordKey]) : '',
    status: statusKey ? (extractPropertyValue(props[statusKey]) || 'Active') : 'Active',
    level: levelKey ? (extractPropertyValue(props[levelKey]) || 'Normal') : 'Normal',
    expireDate: expireDateKey ? extractPropertyValue(props[expireDateKey]) : null,
    inviteCode: inviteCodeKey ? extractPropertyValue(props[inviteCodeKey]) : '',
    remark: remarkKey ? extractPropertyValue(props[remarkKey]) : '',
    createdAt: page.created_time
  }
}

/**
 * 根据用户名查询会员信息
 * @param {string} username 用户名
 * @returns {Promise<object|null>} 会员对象或 null
 */
export async function findMemberByUsername(username) {
  if (!username) return null
  const trimmed = String(username).trim()
  const cacheKey = `member_user_${trimmed}`

  // 1. 尝试从本地缓存中获取（缓存 3 分钟）
  const cached = await getCache(cacheKey)
  if (cached) {
    return cached
  }

  const client = getNotionClient()
  const databaseId = await resolveMembersDatabaseId(client)

  if (!client || !databaseId) {
    console.warn('[MemberNotion] 未配置 NOTION_API_TOKEN 或未探测到会员数据库')
    return null
  }

  try {
    // 首次先获取数据库 schema 以确定 Username 的具体列名
    const db = await client.databases.retrieve({ database_id: databaseId })
    const usernameKey = findPropertyKey(db.properties, ['Username', 'username', '账号', '用户名', 'Title']) || 'Username'

    const response = await client.databases.query({
      database_id: databaseId,
      filter: {
        property: usernameKey,
        title: {
          equals: trimmed
        }
      },
      page_size: 1
    })

    if (!response.results || response.results.length === 0) {
      return null
    }

    const member = parseMemberPage(response.results[0])
    // 写入内存缓存（3 分钟）
    await setCache(cacheKey, member, 180)
    return member
  } catch (error) {
    console.error('[MemberNotion] 查询会员失败:', error.message)
    return null
  }
}

/**
 * 在 Notion 中创建新会员记录
 * @param {object} param0 { username, password, inviteCode, expireDate, remark }
 * @returns {Promise<object>} 返回创建成功的会员对象
 */
export async function createMember({ username, password, inviteCode = '', expireDate = null, remark = '', level = 'VIP' }) {
  const client = getNotionClient()
  if (!client) {
    throw new Error('未获取到 Notion API Token (NOTION_ACCESS_TOKEN)。请检查 Vercel 环境变量中是否已配置 NOTION_ACCESS_TOKEN，生效环境是否勾选了 Production 与 Preview，并确保已重新部署（Redeploy）。')
  }

  let databaseId = await resolveMembersDatabaseId(client)
  if (!databaseId) {
    const cleanRootPageId = (process.env.NOTION_PAGE_ID || '').replace(/-/g, '').trim()
    databaseId = await autoCreateMembersDatabase(client, cleanRootPageId)
  }

  if (!databaseId) {
    const detail = global.__lastMembersDbError ? `具体原因: ${global.__lastMembersDbError}` : '请确认已在 Notion 页面右上角通过「··· ➔ Connect to / 品 集成」添加集成授权，且开启了写入权限。'
    throw new Error(`系统尚未配置或探测到 Notion 会员数据库（NOTION_MEMBERS_DATABASE_ID）。${detail}`)
  }

  // 写入前使用 bcrypt 哈希密码
  const bcrypt = require('bcryptjs')
  const hashedPassword = bcrypt.hashSync(String(password).trim(), 10)
  password = hashedPassword

  // 先获取数据库 schema，动态匹配字段名和属性类型
  const db = await client.databases.retrieve({ database_id: databaseId })
  const props = db.properties

  const usernameKey = findPropertyKey(props, ['Username', 'username', '账号', '用户名', 'Title']) || 'Username'
  const passwordKey = findPropertyKey(props, ['Password', 'password', '密码']) || 'Password'
  const statusKey = findPropertyKey(props, ['Status', 'status', '状态']) || 'Status'
  const expireDateKey = findPropertyKey(props, ['ExpireDate', 'expire_date', 'expireDate', '到期时间', '有效期'])
  const inviteCodeKey = findPropertyKey(props, ['InviteCode', 'invite_code', 'inviteCode', '邀请码'])
  const remarkKey = findPropertyKey(props, ['Remark', 'remark', '备注'])
  const levelKey = findPropertyKey(props, ['Level', 'level', '会员等级', '等级'])

  // 构建 Notion 新增页面属性
  const pageProperties = {}

  // 用户名 (Title)
  pageProperties[usernameKey] = {
    title: [
      {
        text: {
          content: String(username).trim()
        }
      }
    ]
  }

  // 密码 (RichText)
  pageProperties[passwordKey] = {
    rich_text: [
      {
        text: {
          content: String(password).trim()
        }
      }
    ]
  }

  // 状态 (Select 或 Status)
  if (statusKey && props[statusKey]) {
    const statusType = props[statusKey].type
    if (statusType === 'select') {
      pageProperties[statusKey] = { select: { name: 'Active' } }
    } else if (statusType === 'status') {
      pageProperties[statusKey] = { status: { name: 'Active' } }
    }
  }

  // 到期时间 (Date)
  if (expireDateKey && expireDate) {
    pageProperties[expireDateKey] = {
      date: {
        start: new Date(expireDate).toISOString().split('T')[0]
      }
    }
  }

  // 邀请码 (RichText)
  if (inviteCodeKey && inviteCode) {
    pageProperties[inviteCodeKey] = {
      rich_text: [
        {
          text: {
            content: String(inviteCode).trim()
          }
        }
      ]
    }
  }

  // 备注 (RichText)
  if (remarkKey && remark) {
    pageProperties[remarkKey] = {
      rich_text: [
        {
          text: {
            content: String(remark).trim()
          }
        }
      ]
    }
  }

  // 会员等级 (Select)
  if (levelKey && props[levelKey]) {
    pageProperties[levelKey] = {
      select: {
        name: normalizeLevelName(level)
      }
    }
  }

  const newPage = await client.pages.create({
    parent: { database_id: databaseId },
    properties: pageProperties
  })

  // 清理用户可能存在的脏缓存
  await delCache(`member_user_${String(username).trim()}`)

  return parseMemberPage(newPage)
}

/**
 * 更新会员密码（用于密码格式自动升级）
 * @param {string} memberId Notion 页面 ID
 * @param {string} hashedPassword bcrypt 哈希后的新密码
 */
export async function updateMemberPassword(memberId, hashedPassword) {
  const client = getNotionClient()
  if (!client) {
    throw new Error('未配置 Notion API 客户端')
  }

  // 获取页面以确认密码字段名称
  const page = await client.pages.retrieve({ page_id: memberId })
  const props = page.properties
  const passwordKey = findPropertyKey(props, ['Password', 'password', '密码']) || 'Password'

  await client.pages.update({
    page_id: memberId,
    properties: {
      [passwordKey]: {
        rich_text: [
          {
            text: {
              content: String(hashedPassword).trim()
            }
          }
        ]
      }
    }
  })
}

/**
 * 校验并消耗邀请码
 * @param {string} inviteCode 邀请码
 * @returns {Promise<{ valid: boolean, message?: string, days?: number }>}
 */
export async function verifyAndConsumeInviteCode(inviteCode) {
  if (!inviteCode) {
    return { valid: false, message: '请输入邀请码' }
  }
  const trimmed = String(inviteCode).trim()

  const client = getNotionClient()
  if (!client) {
    return {
      valid: false,
      message: '系统尚未配置 Notion API Token (NOTION_ACCESS_TOKEN)，请联系管理员在 Vercel 环境变量中完成配置'
    }
  }

  let databaseId = await resolveInvitesDatabaseId(client)
  if (!databaseId) {
    const cleanRootPageId = (process.env.NOTION_PAGE_ID || '').replace(/-/g, '').trim()
    databaseId = await autoCreateInvitesDatabase(client, cleanRootPageId)
  }

  if (!databaseId) {
    return {
      valid: false,
      message: '系统尚未配置或探测到邀请码数据库（NOTION_INVITES_DATABASE_ID），请联系管理员'
    }
  }

  try {
    const db = await client.databases.retrieve({ database_id: databaseId })
    const codeKey = findPropertyKey(db.properties, ['Code', 'code', '邀请码', 'Title']) || 'Code'
    const statusKey = findPropertyKey(db.properties, ['Status', 'status', '状态'])
    const maxUsesKey = findPropertyKey(db.properties, ['MaxUses', 'max_uses', 'maxUses', '最大次数', '次数'])
    const usedCountKey = findPropertyKey(db.properties, ['UsedCount', 'used_count', 'usedCount', '已用次数'])
    const daysKey = findPropertyKey(db.properties, ['Days', 'days', '有效天数', '赠送天数'])
    const levelKey = findPropertyKey(db.properties, ['Level', 'level', '会员等级', '等级'])

    const response = await client.databases.query({
      database_id: databaseId,
      filter: {
        property: codeKey,
        title: {
          equals: trimmed
        }
      },
      page_size: 1
    })

    if (!response.results || response.results.length === 0) {
      return { valid: false, message: '无效的邀请码，请核对后重试' }
    }

    const invitePage = response.results[0]
    const props = invitePage.properties

    // 检查状态
    const statusVal = statusKey ? extractPropertyValue(props[statusKey]) : 'Active'
    if (statusVal && !/^(active|有效|正常)$/i.test(statusVal)) {
      return { valid: false, message: '该邀请码已被禁用或已失效' }
    }

    // 检查最大使用次数与已用次数
    const maxUses = maxUsesKey ? (extractPropertyValue(props[maxUsesKey]) ?? 1) : 1
    const usedCount = usedCountKey ? (extractPropertyValue(props[usedCountKey]) ?? 0) : 0

    if (maxUses > 0 && usedCount >= maxUses) {
      return { valid: false, message: '该邀请码的使用次数已达上限' }
    }

    // 提取赠送会员天数与会员等级
    const days = daysKey ? (extractPropertyValue(props[daysKey]) ?? 0) : 0
    const inviteLevel = levelKey ? (extractPropertyValue(props[levelKey]) || 'VIP') : 'VIP'

    // 更新邀请码的使用次数与状态
    const newUsedCount = usedCount + 1
    const updateProperties = {}

    if (usedCountKey) {
      updateProperties[usedCountKey] = {
        number: newUsedCount
      }
    }

    // 如果达到最大次数，自动将状态更新为 Used/已用完
    if (maxUses > 0 && newUsedCount >= maxUses && statusKey) {
      const statusType = db.properties[statusKey]?.type
      if (statusType === 'select') {
        updateProperties[statusKey] = { select: { name: 'Used' } }
      } else if (statusType === 'status') {
        updateProperties[statusKey] = { status: { name: 'Used' } }
      }
    }

    if (Object.keys(updateProperties).length > 0) {
      await client.pages.update({
        page_id: invitePage.id,
        properties: updateProperties
      })
    }

    return {
      valid: true,
      days: Number(days) || 0,
      level: String(inviteLevel || 'VIP').toUpperCase()
    }
  } catch (error) {
    console.error('[MemberNotion] 校验邀请码失败:', error)
    return { valid: false, message: '校验邀请码时发生异常，请稍后再试' }
  }
}

/**
 * 查询会员列表（供管理员后台查看）
 * @returns {Promise<Array>}
 */
export async function listMembers() {
  const client = getNotionClient()
  const databaseId = await resolveMembersDatabaseId(client)
  if (!client || !databaseId) return []

  try {
    const db = await client.databases.retrieve({ database_id: databaseId })
    const props = db.properties
    const usernameKey = findPropertyKey(props, ['Username', 'username', '账号', '用户名', 'Title']) || 'Username'
    const statusKey = findPropertyKey(props, ['Status', 'status', '状态'])
    const expireDateKey = findPropertyKey(props, ['ExpireDate', 'expire_date', 'expireDate', '到期时间', '有效期'])
    const inviteCodeKey = findPropertyKey(props, ['InviteCode', 'invite_code', 'inviteCode', '邀请码'])
    const levelKey = findPropertyKey(props, ['Level', 'level', '会员等级', '等级'])

    const response = await client.databases.query({
      database_id: databaseId,
      page_size: 100
    })

    return (response.results || []).map(page => {
      const p = page.properties
      return {
        id: page.id,
        username: usernameKey ? extractPropertyValue(p[usernameKey]) : '',
        level: normalizeLevelName(levelKey ? extractPropertyValue(p[levelKey]) : 'Normal'),
        status: (statusKey ? extractPropertyValue(p[statusKey]) : 'Active') || 'Active',
        expireDate: expireDateKey ? extractPropertyValue(p[expireDateKey]) : null,
        inviteCode: inviteCodeKey ? extractPropertyValue(p[inviteCodeKey]) : '',
        createdAt: page.created_time
      }
    })
  } catch (error) {
    console.error('[MemberNotion] 获取会员列表失败:', error.message)
    return []
  }
}

/**
 * 查询邀请码列表（供管理员后台查看）
 * @returns {Promise<Array>}
 */
export async function listInviteCodes() {
  const client = getNotionClient()
  const databaseId = await resolveInvitesDatabaseId(client)
  if (!client || !databaseId) return []

  try {
    const db = await client.databases.retrieve({ database_id: databaseId })
    const props = db.properties
    const codeKey = findPropertyKey(props, ['Code', 'code', '邀请码', 'Title']) || 'Code'
    const statusKey = findPropertyKey(props, ['Status', 'status', '状态'])
    const maxUsesKey = findPropertyKey(props, ['MaxUses', 'max_uses', 'maxUses', '最大次数', '次数'])
    const usedCountKey = findPropertyKey(props, ['UsedCount', 'used_count', 'usedCount', '已用次数'])
    const daysKey = findPropertyKey(props, ['Days', 'days', '有效天数', '赠送天数'])
    const levelKey = findPropertyKey(props, ['Level', 'level', '会员等级', '等级'])
    const remarkKey = findPropertyKey(props, ['Remark', 'remark', '备注'])

    const response = await client.databases.query({
      database_id: databaseId,
      page_size: 100
    })

    return (response.results || []).map(page => {
      const p = page.properties
      const maxUses = maxUsesKey ? (extractPropertyValue(p[maxUsesKey]) ?? 1) : 1
      const usedCount = usedCountKey ? (extractPropertyValue(p[usedCountKey]) ?? 0) : 0
      const status = statusKey ? (extractPropertyValue(p[statusKey]) || 'Active') : 'Active'
      const code = codeKey ? extractPropertyValue(p[codeKey]) : ''
      const level = (levelKey ? extractPropertyValue(p[levelKey]) : 'VIP') || 'VIP'
      const days = daysKey ? (extractPropertyValue(p[daysKey]) ?? 0) : 0
      const remark = remarkKey ? extractPropertyValue(p[remarkKey]) : ''

      return {
        id: page.id,
        code,
        level,
        status,
        maxUses,
        usedCount,
        days,
        remark,
        isSingleUse: maxUses === 1,
        isUnlimited: maxUses === 0 || maxUses >= 9999,
        createdAt: page.created_time
      }
    })
  } catch (error) {
    console.error('[MemberNotion] 获取邀请码列表失败:', error.message)
    return []
  }
}

/**
 * 后台创建邀请码（支持单人一次性码与多人固定通用码）
 * @param {object} param0 { code, level, maxUses, days, remark }
 * @returns {Promise<object>}
 */
export async function createInviteCode({ code, level = 'VIP', maxUses = 1, days = 0, remark = '' }) {
  const client = getNotionClient()
  if (!client) {
    throw new Error('未获取到 Notion API Token (NOTION_ACCESS_TOKEN)。请检查 Vercel 环境变量中是否已配置 NOTION_ACCESS_TOKEN，生效环境是否勾选了 Production 与 Preview，并确保已重新部署（Redeploy）。')
  }

  let databaseId = await resolveInvitesDatabaseId(client)
  if (!databaseId) {
    const cleanRootPageId = (process.env.NOTION_PAGE_ID || '').replace(/-/g, '').trim()
    databaseId = await autoCreateInvitesDatabase(client, cleanRootPageId)
  }

  if (!databaseId) {
    const detail = global.__lastInvitesDbError ? `具体原因: ${global.__lastInvitesDbError}` : '请确认已在 Notion 页面右上角通过「··· ➔ Connect to / 品 集成」添加集成授权，且开启了写入权限。'
    throw new Error(`未配置或未探测到邀请码数据库（NOTION_INVITES_DATABASE_ID）。${detail}`)
  }

  const db = await client.databases.retrieve({ database_id: databaseId })
  const props = db.properties
  const codeKey = findPropertyKey(props, ['Code', 'code', '邀请码', 'Title']) || 'Code'
  const statusKey = findPropertyKey(props, ['Status', 'status', '状态'])
  const maxUsesKey = findPropertyKey(props, ['MaxUses', 'max_uses', 'maxUses', '最大次数', '次数'])
  const usedCountKey = findPropertyKey(props, ['UsedCount', 'used_count', 'usedCount', '已用次数'])
  const daysKey = findPropertyKey(props, ['Days', 'days', '有效天数', '赠送天数'])
  const levelKey = findPropertyKey(props, ['Level', 'level', '会员等级', '等级'])
  const remarkKey = findPropertyKey(props, ['Remark', 'remark', '备注'])

  const pageProperties = {}
  pageProperties[codeKey] = {
    title: [{ text: { content: String(code).trim() } }]
  }

  if (levelKey && props[levelKey]) {
    pageProperties[levelKey] = { select: { name: normalizeLevelName(level) } }
  }

  if (statusKey && props[statusKey]) {
    const statusType = props[statusKey].type
    if (statusType === 'select') pageProperties[statusKey] = { select: { name: 'Active' } }
    else if (statusType === 'status') pageProperties[statusKey] = { status: { name: 'Active' } }
  }

  if (maxUsesKey && props[maxUsesKey]) {
    pageProperties[maxUsesKey] = { number: Number(maxUses) }
  }

  if (usedCountKey && props[usedCountKey]) {
    pageProperties[usedCountKey] = { number: 0 }
  }

  if (daysKey && props[daysKey] && Number(days) > 0) {
    pageProperties[daysKey] = { number: Number(days) }
  }

  if (remarkKey && props[remarkKey] && remark) {
    pageProperties[remarkKey] = { rich_text: [{ text: { content: String(remark) } }] }
  }

  const newPage = await client.pages.create({
    parent: { database_id: databaseId },
    properties: pageProperties
  })

  return { id: newPage.id, code, level, maxUses, days, status: 'Active' }
}

/**
 * 更新邀请码状态（作废/恢复）
 */
export async function updateInviteCodeStatus(pageId, newStatus = 'Disabled') {
  const client = getNotionClient()
  if (!client) throw new Error('未获取到 Notion API Token (NOTION_ACCESS_TOKEN)')
  const databaseId = await resolveInvitesDatabaseId(client)
  if (!databaseId) throw new Error('未配置或未探测到邀请码数据库')

  const db = await client.databases.retrieve({ database_id: databaseId })
  const statusKey = findPropertyKey(db.properties, ['Status', 'status', '状态'])
  if (!statusKey) return false

  const statusType = db.properties[statusKey].type
  const updateProps = {}
  if (statusType === 'select') updateProps[statusKey] = { select: { name: newStatus } }
  else if (statusType === 'status') updateProps[statusKey] = { status: { name: newStatus } }

  await client.pages.update({ page_id: pageId, properties: updateProps })
  return true
}

/**
 * 生成防猜解、互不相同的高随机粉丝访问码
 * @param {'alphanumeric'|'number'} format 格式模式：'alphanumeric' (大写字母数字防混淆) 或 'number' (6位纯数字)
 * @returns {string} 随机专属访问码
 */
export function generateRandomFansCode(format = 'alphanumeric') {
  const crypto = require('crypto')
  if (format === 'number') {
    // 6 位高随机纯数字 (100000 - 999999)
    const bytes = crypto.randomBytes(4)
    const num = bytes.readUInt32BE(0)
    return String(100000 + (num % 900000))
  }
  // 6 位大写字母与数字组合，排除易混淆字符 0, O, 1, I (组合数超过 7.2 亿种)
  const chars = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
  let res = ''
  const bytes = crypto.randomBytes(6)
  for (let i = 0; i < 6; i++) {
    res += chars.charAt(bytes[i] % chars.length)
  }
  return res
}

/**
 * 自动扫描并补齐 Notion 博客文章数据库中的粉丝码与会员等级
 * 若勾选 fans 但未填 fans_code：为每篇自动生成独立的互不相同的随机专属访问码！
 * 若勾选 vip 但未填 vip_level：自动补充 VIP 等级
 * @param {object} options 配置项
 * @param {'alphanumeric'|'number'|'custom'} options.codeFormat 随机码类型
 * @param {string} options.fallbackCode 备用固定暗号
 */
export async function syncNotionArticleProperties({ codeFormat = 'alphanumeric', fallbackCode = '' } = {}) {
  const client = getNotionClient()
  const rawId = process.env.NOTION_POSTS_DATABASE_ID || process.env.NOTION_PAGE_ID || (typeof BLOG !== 'undefined' ? BLOG?.NOTION_PAGE_ID : '') || ''
  const blogDbId = await resolvePostDatabaseId(client, rawId)
  if (!client || !blogDbId) {
    throw new Error('未配置 Notion API Token 或未找到博客文章数据库')
  }

  const response = await client.databases.query({
    database_id: blogDbId,
    page_size: 100
  })

  let updatedFansCount = 0
  let updatedVipCount = 0
  const updatedItems = []

  for (const page of response.results) {
    const title = page.properties.title?.title?.[0]?.plain_text || '无标题'
    const isFansFormula = page.properties.fans_code?.type === 'formula'
    const isVipFormula = page.properties.vip_level?.type === 'formula'
    const fans = page.properties.fans?.checkbox
    const fansCode = page.properties.fans_code?.multi_select || []
    const vip = page.properties.vip?.checkbox
    const vipLevel = page.properties.vip_level?.multi_select || []

    const needFans = !isFansFormula && fans && fansCode.length === 0
    const needVip = !isVipFormula && vip && vipLevel.length === 0

    if (needFans || needVip) {
      const updateProps = {}
      let generatedCode = null

      if (needFans) {
        // 为每一篇单独生成互不相同的高强度随机专属码
        generatedCode = codeFormat === 'custom' && fallbackCode
          ? String(fallbackCode).trim()
          : generateRandomFansCode(codeFormat)
        updateProps.fans_code = { multi_select: [{ name: generatedCode }] }
        updatedFansCount++
      }

      if (needVip) {
        updateProps.vip_level = { multi_select: [{ name: 'VIP' }] }
        updatedVipCount++
      }

      await client.pages.update({
        page_id: page.id,
        properties: updateProps
      })

      updatedItems.push({
        title,
        fansCode: generatedCode,
        vipLevel: needVip ? 'VIP' : null
      })
    }
  }

  return {
    totalScanned: response.results.length,
    updatedFansCount,
    updatedVipCount,
    updatedItems,
    updatedTitles: updatedItems.map(i => i.title)
  }
}

// 全局更新锁，避免并发重复写回同一篇文章
const ongoingPageUpdates = new Set()

/**
 * 针对单篇 Notion 文章精准检查并补齐 fans_code 与 vip_level 属性
 * @param {string} pageId Notion 页面 ID
 * @param {object} options 配置项
 */
export async function syncSingleNotionArticle(pageId, { codeFormat = 'alphanumeric', fallbackCode = '' } = {}) {
  if (!pageId) return { updated: false, reason: '缺少 pageId' }
  const cleanId = String(pageId).replace(/-/g, '')
  if (ongoingPageUpdates.has(cleanId)) {
    return { updated: false, reason: '该页面正在更新中，防抖跳过' }
  }

  ongoingPageUpdates.add(cleanId)
  try {
    const client = getNotionClient()
    if (!client) {
      return { updated: false, reason: '未配置 Notion API Token' }
    }

    const page = await client.pages.retrieve({ page_id: pageId })
    const title = page.properties.title?.title?.[0]?.plain_text || '未命名文章'
    const isFansFormula = page.properties.fans_code?.type === 'formula'
    const isVipFormula = page.properties.vip_level?.type === 'formula'
    const fans = page.properties.fans?.checkbox
    const fansCode = page.properties.fans_code?.multi_select || []
    const vip = page.properties.vip?.checkbox
    const vipLevel = page.properties.vip_level?.multi_select || []

    const needFans = !isFansFormula && fans && fansCode.length === 0
    const needVip = !isVipFormula && vip && vipLevel.length === 0

    if (!needFans && !needVip) {
      return { updated: false, reason: isFansFormula || isVipFormula ? '属性为公式自动计算列，无需程序写入' : '属性已完整，无需补齐' }
    }

    const updateProps = {}
    let generatedCode = null

    if (needFans) {
      generatedCode = codeFormat === 'custom' && fallbackCode
        ? String(fallbackCode).trim()
        : generateRandomFansCode(codeFormat)
      updateProps.fans_code = { multi_select: [{ name: generatedCode }] }
    }

    if (needVip) {
      updateProps.vip_level = { multi_select: [{ name: 'VIP' }] }
    }

    await client.pages.update({
      page_id: pageId,
      properties: updateProps
    })

    console.log(`[NotionSync] ✅ 成功为文章「${title}」自动回写属性：fans_code=${generatedCode || '-'}, vip_level=${needVip ? 'VIP' : '-'}`)
    return {
      updated: true,
      title,
      fansCode: generatedCode,
      vipLevel: needVip ? 'VIP' : null
    }
  } catch (err) {
    console.error(`[NotionSync] 自动回写文章 ${pageId} 失败:`, err.message)
    return { updated: false, error: err.message }
  } finally {
    ongoingPageUpdates.delete(cleanId)
  }
}

/**
 * 自动解析并获取配置中心数据库 ID
 */
async function resolveNotionConfigDbId(client) {
  if (process.env.NOTION_CONFIG_DB_ID && process.env.NOTION_CONFIG_DB_ID.trim()) {
    return process.env.NOTION_CONFIG_DB_ID.trim()
  }
  if (global.__notionConfigDatabaseId) {
    return global.__notionConfigDatabaseId
  }
  if (!client) return ''
  try {
    const searchRes = await client.search({
      filter: { value: 'database', property: 'object' },
      page_size: 100
    })
    const databases = searchRes.results || []
    let target = databases.find(db => {
      const title = db.title?.[0]?.plain_text || ''
      return /^(CONFIG-TABLE|Config-Table)$/i.test(title.trim())
    })
    if (!target) {
      target = databases.find(db => {
        const title = db.title?.[0]?.plain_text || ''
        return /(CONFIG|配置)/i.test(title)
      })
    }
    if (target && target.id) {
      global.__notionConfigDatabaseId = target.id
      return target.id
    }
  } catch (e) {}
  return ''
}

/**
 * 从 Notion 配置中心读取粉丝专区配置（通用暗号与引导文案）
 */
export async function getFansConfigFromNotion() {
  const client = getNotionClient()
  const configDbId = await resolveNotionConfigDbId(client)
  if (!client || !configDbId) {
    return {
      defaultPasscode: '888888',
      unlockTips: '关注公众号或联系博主获取解锁验证码'
    }
  }

  try {
    const resp = await client.databases.query({
      database_id: configDbId,
      page_size: 100
    })

    let defaultPasscode = '888888'
    let unlockTips = '关注公众号或联系博主获取解锁验证码'

    for (const r of resp.results) {
      const name = r.properties['配置名']?.title?.[0]?.plain_text
      const val = r.properties['配置值']?.rich_text?.[0]?.plain_text
      if (name === 'HEO_FANS_DEFAULT_PASSCODE' && val) {
        defaultPasscode = String(val).trim()
      }
      if (name === 'HEO_FANS_UNLOCK_TIPS' && val) {
        unlockTips = String(val).trim()
      }
    }

    return { defaultPasscode, unlockTips }
  } catch (err) {
    console.warn('[getFansConfigFromNotion] 读取异常:', err.message)
    return {
      defaultPasscode: '888888',
      unlockTips: '关注公众号或联系博主获取解锁验证码'
    }
  }
}

/**
 * 将粉丝专区通用暗号与引导文案持久化写入 Notion 配置中心
 * @param {object} params
 * @param {string} params.defaultPasscode
 * @param {string} params.unlockTips
 */
export async function saveFansConfigToNotion({ defaultPasscode, unlockTips } = {}) {
  const client = getNotionClient()
  const configDbId = await resolveNotionConfigDbId(client)
  if (!client || !configDbId) {
    throw new Error('未配置 Notion API 客户端或未探测到配置中心数据库 ID')
  }

  // 1. 查询现有的配置中心数据
  const resp = await client.databases.query({
    database_id: configDbId,
    page_size: 100
  })

  const existingMap = new Map()
  resp.results.forEach(r => {
    const name = r.properties['配置名']?.title?.[0]?.plain_text
    if (name) {
      existingMap.set(name, r.id)
    }
  })

  const updates = []
  if (defaultPasscode !== undefined && defaultPasscode !== null) {
    const strVal = String(defaultPasscode).trim()
    if (strVal) {
      updates.push({ key: 'HEO_FANS_DEFAULT_PASSCODE', value: strVal })
    }
  }
  if (unlockTips !== undefined && unlockTips !== null) {
    const strVal = String(unlockTips).trim()
    if (strVal) {
      updates.push({ key: 'HEO_FANS_UNLOCK_TIPS', value: strVal })
    }
  }

  for (const { key, value } of updates) {
    const pageId = existingMap.get(key)
    if (pageId) {
      await client.pages.update({
        page_id: pageId,
        properties: {
          '配置值': { rich_text: [{ text: { content: value } }] },
          '启用': { checkbox: true }
        }
      })
    } else {
      await client.pages.create({
        parent: { database_id: configDbId },
        properties: {
          '配置名': { title: [{ text: { content: key } }] },
          '配置值': { rich_text: [{ text: { content: value } }] },
          '启用': { checkbox: true }
        }
      })
    }
  }

  // 2. 清理相关缓存与本地配置
  try {
    cleanFileCache()
    await cleanMemCache()
  } catch (e) {
    console.warn('[saveFansConfigToNotion] 清理缓存异常:', e.message)
  }

  return { success: true }
}

const memberNotion = {
  getNotionClient,
  getMembersDatabaseId,
  getInvitesDatabaseId,
  resolveMembersDatabaseId,
  resolveInvitesDatabaseId,
  findMemberByUsername,
  createMember,
  updateMemberPassword,
  verifyAndConsumeInviteCode,
  listMembers,
  listInviteCodes,
  createInviteCode,
  updateInviteCodeStatus,
  generateRandomFansCode,
  syncNotionArticleProperties,
  getFansConfigFromNotion,
  saveFansConfigToNotion,
  autoCreateInvitesDatabase,
  autoCreateMembersDatabase,
  initMemberDatabases
}

export default memberNotion

