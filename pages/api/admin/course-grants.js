/**
 * 后台课程授权管理 API（由 middleware admin 鉴权保护）
 * GET    /api/admin/course-grants?username=&courseId=  列表
 * POST   /api/admin/course-grants { username, courseId, days, source, remark } 手动授权
 * DELETE /api/admin/course-grants { id } 撤销授权
 */
import { createGrant, listGrants, revokeGrant } from '@/lib/course/notionCourse'
import { withSecurity } from '@/lib/middleware/withSecurity'

async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const grants = await listGrants({
        username: req.query.username || '',
        courseId: req.query.courseId || ''
      })
      return res.status(200).json({ success: true, grants })
    }

    if (req.method === 'POST') {
      const { username, courseId, days = 0, source = '手动授权', remark = '' } = req.body || {}
      if (!username || !String(username).trim()) {
        return res.status(400).json({ success: false, error: '请填写学员账号' })
      }
      if (!courseId || !String(courseId).trim()) {
        return res.status(400).json({ success: false, error: '请填写课程 ID（course_id）' })
      }
      const validDays = Number(days) || 0
      const expireDate =
        validDays > 0
          ? new Date(Date.now() + validDays * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
          : null
      const grant = await createGrant({
        username: String(username).trim(),
        courseId: String(courseId).trim(),
        source,
        expireDate,
        remark
      })
      return res.status(200).json({ success: true, grant })
    }

    if (req.method === 'DELETE') {
      const { id } = req.body || {}
      if (!id) return res.status(400).json({ success: false, error: '缺少授权记录 ID' })
      await revokeGrant(id)
      return res.status(200).json({ success: true, message: '授权已撤销' })
    }

    return res.status(405).json({ success: false, error: '不支持的请求方法' })
  } catch (error) {
    console.error('[AdminCourseGrants] 异常:', error)
    return res.status(500).json({ success: false, error: error.message || '操作失败' })
  }
}

export default withSecurity(handler, { rateLimit: { limit: 30, windowMs: 60000 } })
