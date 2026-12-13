/**
 * 后台课程管理选项聚合 API（由 middleware admin 鉴权 + 内部 Token 双重保护）
 * GET /api/admin/course-options
 * 返回文章库中已有的系列课程列表与会员库中已有的学员账号列表（严格脱敏，不含密码与 video_block_id）。
 */
import { verifyRequestToken } from '@/lib/admin/auth'
import { listAdminCourseOptions } from '@/lib/course/courseOptions'
import { withSecurity } from '@/lib/middleware/withSecurity'

async function handler(req, res) {
  if (!verifyRequestToken(req)) {
    return res.status(401).json({ success: false, error: '未授权：请先登录管理员后台' })
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, error: '仅支持 GET 请求' })
  }

  try {
    const { courses, members } = await listAdminCourseOptions()
    return res.status(200).json({
      success: true,
      courses,
      members
    })
  } catch (error) {
    console.error('[AdminCourseOptions] 获取课程与学员选项失败:', error)
    return res.status(500).json({
      success: false,
      error: error.message || '加载课程与学员列表失败'
    })
  }
}

export default withSecurity(handler, { rateLimit: { limit: 60, windowMs: 60000 } })
