/**
 * 会员认证工具模块
 * 使用 Node.js crypto 的 HMAC-SHA256 实现会员安全 Token 签发与鉴权
 * 保持轻量、无第三方外部认证依赖
 */
const crypto = require('crypto')

// 默认会员登录有效时长：7 天（单位：秒）
const DEFAULT_EXPIRY_SECONDS = 7 * 24 * 60 * 60
// 记住我时有效时长：30 天（单位：秒）
const REMEMBER_ME_EXPIRY_SECONDS = 30 * 24 * 60 * 60

/**
 * 会员等级权重映射表
 * Normal: 0 (普通学员账号，无会员权益，仅可凭课程单独授权观看)
 * VIP: 1 (普通会员)
 * SVIP: 2 (高级尊享会员，可畅读普通会员与高级会员全部内容)
 */
export const MEMBER_LEVELS = {
  NORMAL: 0,
  VIP: 1,
  SVIP: 2
}

/**
 * 规范化会员等级名称；未知/缺失等级一律按普通学员 Normal 处理，
 * 绝不默认提升为 VIP。
 * @param {string} level
 * @returns {'Normal'|'VIP'|'SVIP'}
 */
export function normalizeMemberLevel(level) {
  const norm = String(level || '').trim().toUpperCase()
  if (norm === 'SVIP' || norm === '高级会员' || norm === '尊享会员') return 'SVIP'
  if (norm === 'VIP' || norm === '普通会员') return 'VIP'
  return 'Normal'
}

/**
 * 校验会员等级是否有权限访问目标等级内容
 * @param {string} userLevel 用户当前的等级（缺失/未知按 Normal=0）
 * @param {string} requiredLevel 文章要求的最低等级（缺失/无要求返回 true）
 * @returns {boolean}
 */
export function hasAccessLevel(userLevel, requiredLevel) {
  if (!requiredLevel || /^(无|none|null)$/i.test(String(requiredLevel).trim())) {
    return true
  }
  const userWeight = MEMBER_LEVELS[normalizeMemberLevel(userLevel).toUpperCase()] ?? 0
  const reqWeight = MEMBER_LEVELS[normalizeMemberLevel(requiredLevel).toUpperCase()] ?? 0
  return userWeight >= reqWeight
}

/**
 * 获取会员签名密钥
 * @returns {string}
 */
export function getMemberSecret() {
  if (process.env.MEMBER_AUTH_SECRET) return process.env.MEMBER_AUTH_SECRET
  if (process.env.NOTION_PAGE_ID) return process.env.NOTION_PAGE_ID + '_member_secret'
  
  console.warn('【强烈警告】未设置 MEMBER_AUTH_SECRET 和 ADMIN_PASSWORD 等安全密钥，系统正在使用弱默认密钥派生机制，存在严重安全风险！请立即在环境变量中配置 MEMBER_AUTH_SECRET。')
  
  // 基于当前站点唯一特征派生跨 Lambda 实例确定性安全密钥，防止 Serverless 多实例随机数不一致
  const deterministicSeed = process.env.NOTION_PAGE_ID || 'notion_repo_member_stable_seed_2026'
  return crypto.createHash('sha256').update(deterministicSeed + '_member_auth_salt_2026').digest('hex')
}


/**
 * Base64url 编码
 * @param {string} str 原始字符串
 * @returns {string}
 */
function base64urlEncode(str) {
  return Buffer.from(str, 'utf-8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

/**
 * Base64url 解码
 * @param {string} str base64url 编码字符串
 * @returns {string}
 */
function base64urlDecode(str) {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/')
  while (base64.length % 4 !== 0) {
    base64 += '='
  }
  return Buffer.from(base64, 'base64').toString('utf-8')
}

/**
 * 生成 HMAC-SHA256 签名
 * @param {string} data 待签名数据
 * @returns {string}
 */
function hmacSign(data) {
  return crypto
    .createHmac('sha256', getMemberSecret())
    .update(data)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

/**
 * 计算字符串的 SHA256 哈希值（用于密码校验）
 * @param {string} str 待计算明文
 * @returns {string}
 */
export function sha256Hex(str) {
  if (!str) return ''
  return crypto.createHash('sha256').update(String(str)).digest('hex')
}

/**
 * 校验密码是否匹配
 * 支持：明文比对、或者输入明文的 SHA256 与 Notion 中存储的哈希比对
 * @param {string} inputPassword 用户输入的密码
 * @param {string} storedPassword Notion 数据库中存储的密码
 * @returns {boolean}
 */
export function verifyPassword(inputPassword, storedPassword) {
  if (!inputPassword || !storedPassword) return false
  const inputStr = String(inputPassword).trim()
  const storedStr = String(storedPassword).trim()

  const bcrypt = require('bcryptjs')
  // 1. bcrypt比对
  if (storedStr.startsWith('$2a$') || storedStr.startsWith('$2b$')) {
    return bcrypt.compareSync(inputStr, storedStr)
  }

  let isMatch = false

  // 2. 直接明文比对（常数时间）
  if (inputStr.length === storedStr.length) {
    if (crypto.timingSafeEqual(Buffer.from(inputStr), Buffer.from(storedStr))) {
      isMatch = true
    }
  }

  // 3. SHA256 摘要比对（常数时间）
  const inputHash = sha256Hex(inputStr).toLowerCase()
  const storedStrLower = storedStr.toLowerCase()
  if (!isMatch && inputHash.length === storedStrLower.length) {
    if (crypto.timingSafeEqual(Buffer.from(inputHash), Buffer.from(storedStrLower))) {
      isMatch = true
    }
  }

  if (isMatch) {
    // 返回标记提示需要升级（向后兼容，真值）
    return { valid: true, needsUpgrade: true }
  }

  return false
}

/**
 * 检查会员是否已过期
 * @param {string|number|Date|null} expireDate 到期日期
 * @returns {boolean} true 表示已过期，false 表示未过期或永久有效
 */
export function isMemberExpired(expireDate) {
  if (!expireDate) return false // 留空表示永久有效
  const exp = new Date(expireDate).getTime()
  if (isNaN(exp)) return false
  return Date.now() > exp
}

/**
 * 签发会员登录凭证 Token
 * @param {object} payload 负载数据 { username, expireDate, role }
 * @param {boolean} rememberMe 是否记住登录
 * @returns {string}
 */
export function signMemberToken(payload, rememberMe = false) {
  const header = { alg: 'HS256', typ: 'JWT' }
  const expirySeconds = rememberMe ? REMEMBER_ME_EXPIRY_SECONDS : DEFAULT_EXPIRY_SECONDS
  const body = {
    ...payload,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + expirySeconds
  }

  const encodedHeader = base64urlEncode(JSON.stringify(header))
  const encodedBody = base64urlEncode(JSON.stringify(body))
  const signature = hmacSign(`${encodedHeader}.${encodedBody}`)

  return `${encodedHeader}.${encodedBody}.${signature}`
}

/**
 * 验证会员登录凭证 Token
 * @param {string} token
 * @returns {object|null} 解码出的 payload，验证失败返回 null
 */
export function verifyMemberToken(token) {
  if (!token || typeof token !== 'string') return null

  const parts = token.split('.')
  if (parts.length !== 3) return null

  const [encodedHeader, encodedBody, signature] = parts

  // 验证签名
  const expectedSignature = hmacSign(`${encodedHeader}.${encodedBody}`)
  if (
    signature.length !== expectedSignature.length ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))
  ) {
    return null
  }

  // 验证过期时间
  try {
    const body = JSON.parse(base64urlDecode(encodedBody))
    const now = Math.floor(Date.now() / 1000)
    if (body.exp && body.exp < now) {
      return null
    }

    // 验证会员业务到期时间
    if (body.expireDate && isMemberExpired(body.expireDate)) {
      return null
    }

    return body
  } catch (err) {
    return null
  }
}

/**
 * 构建设置 HttpOnly Cookie 的头部字符串
 * @param {string} token 凭证
 * @param {boolean} rememberMe 是否记住我
 * @returns {string}
 */
export function buildMemberCookieHeader(token, rememberMe = false) {
  const maxAge = rememberMe ? REMEMBER_ME_EXPIRY_SECONDS : DEFAULT_EXPIRY_SECONDS
  const isSecure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `member_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isSecure}`
}

/**
 * 构建清除 Cookie 的头部字符串
 * @returns {string}
 */
export function buildClearMemberCookieHeader() {
  const isSecure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `member_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${isSecure}`
}

const memberAuth = {
  sha256Hex,
  verifyPassword,
  isMemberExpired,
  signMemberToken,
  verifyMemberToken,
  buildMemberCookieHeader,
  buildClearMemberCookieHeader
}

export default memberAuth
