/**
 * 普通学员注册 API（无邀请码、无会员权益）
 * POST /api/member/register-student
 * 请求体：{ username: string, password: string }
 * 账号等级固定 Normal，仅用于绑定课程单独授权；会员仍走邀请码注册。
 */
import {
  normalizeMemberLevel,
  signMemberToken,
  buildMemberCookieHeader
} from '@/lib/member/auth'
import { findMemberByUsername, createMember } from '@/lib/member/notion'
import { withSecurity } from '@/lib/middleware/withSecurity'

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: '仅支持 POST 请求' })
  }

  const { username, password } = req.body || {}

  if (!username || typeof username !== 'string' || username.trim().length < 2) {
    return res.status(400).json({ success: false, error: '账号至少需要 2 个字符' })
  }
  if (!password || typeof password !== 'string' || password.length < 6) {
    return res.status(400).json({ success: false, error: '密码长度不能少于 6 位' })
  }

  const cleanUsername = username.trim()

  try {
    const existingMember = await findMemberByUsername(cleanUsername)
    if (existingMember) {
      return res.status(409).json({ success: false, error: '该账号已被占用，请更换其他账号或直接登录' })
    }

    const newMember = await createMember({
      username: cleanUsername,
      password: password.trim(),
      inviteCode: '',
      expireDate: null,
      level: 'Normal',
      remark: '普通学员注册（课程）'
    })

    const level = normalizeMemberLevel(newMember.level)
    const token = signMemberToken(
      {
        username: newMember.username,
        expireDate: null,
        status: newMember.status,
        level
      },
      true
    )
    res.setHeader('Set-Cookie', buildMemberCookieHeader(token, true))

    return res.status(200).json({
      success: true,
      message: '学员账号注册成功！',
      member: {
        username: newMember.username,
        expireDate: null,
        status: newMember.status,
        level
      }
    })
  } catch (error) {
    console.error('[StudentRegister] 注册异常:', error)
    return res.status(500).json({
      success: false,
      error: error.message || '服务器创建账号异常，请稍后再试'
    })
  }
}

export default withSecurity(handler, { rateLimit: { limit: 5, windowMs: 300000 } })
