/**
 * 课程视频短时播放令牌（HMAC-SHA256）
 * 绑定账号 + 课程 + 节次文章，默认 10 分钟过期，前端自动续期。
 * 密钥优先 VIDEO_TOKEN_SECRET，其次 MEMBER_AUTH_SECRET，
 * 最后复用会员密钥派生逻辑（生产环境务必设置强随机密钥）。
 */
const crypto = require('crypto')
import { getMemberSecret } from '@/lib/member/auth'

export const PLAYBACK_TOKEN_TTL_SECONDS = 10 * 60

function getVideoSecret() {
  return process.env.VIDEO_TOKEN_SECRET || process.env.MEMBER_AUTH_SECRET || getMemberSecret()
}

function base64urlEncode(str) {
  return Buffer.from(str, 'utf-8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function base64urlDecode(str) {
  let base64 = String(str).replace(/-/g, '+').replace(/_/g, '/')
  while (base64.length % 4 !== 0) base64 += '='
  return Buffer.from(base64, 'base64').toString('utf-8')
}

function hmacSign(data) {
  return crypto
    .createHmac('sha256', getVideoSecret())
    .update(data)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

/**
 * 签发播放令牌。载荷不包含 video_block_id（Base64 可被前端解码），
 * stream 接口验签后按 postId 与 lessonIndex 在服务端重新解析课程配置与视频块。
 */
export function signPlaybackToken(
  { username, courseId, postId, lessonIndex = 0 },
  ttlSeconds = PLAYBACK_TOKEN_TTL_SECONDS
) {
  const now = Math.floor(Date.now() / 1000)
  const safeIndex = Number.isInteger(Number(lessonIndex)) && Number(lessonIndex) >= 0 ? Number(lessonIndex) : 0
  const body = {
    sub: username,
    courseId,
    postId,
    li: safeIndex,
    iat: now,
    exp: now + ttlSeconds
  }
  const encodedBody = base64urlEncode(JSON.stringify(body))
  return `${encodedBody}.${hmacSign(encodedBody)}`
}

export function verifyPlaybackToken(token) {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [encodedBody, signature] = parts
  const expected = hmacSign(encodedBody)
  if (
    signature.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
  ) {
    return null
  }
  try {
    const body = JSON.parse(base64urlDecode(encodedBody))
    if (!body.exp || body.exp < Math.floor(Date.now() / 1000)) return null
    if (!body.sub || !body.courseId || !body.postId) return null
    const li = Number.isInteger(Number(body.li)) && Number(body.li) >= 0 ? Number(body.li) : 0
    return {
      ...body,
      lessonIndex: li
    }
  } catch (err) {
    return null
  }
}
