/**
 * 后台课程兑换码管理 API（由 middleware admin 鉴权保护）
 * GET    /api/admin/course-codes?courseId=&status=  列表
 * POST   /api/admin/course-codes { courseId, count, days, remark } 批量生成
 * DELETE /api/admin/course-codes { id } 作废
 */
import {
  createCourseCodes,
  listCourseCodes,
  revokeCourseCode
} from '@/lib/course/notionCourse'
import { withSecurity } from '@/lib/middleware/withSecurity'

async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const codes = await listCourseCodes({
        courseId: req.query.courseId || '',
        status: req.query.status || ''
      })
      return res.status(200).json({ success: true, codes })
    }

    if (req.method === 'POST') {
      const { courseId, count = 1, days = 0, remark = '' } = req.body || {}
      if (!courseId || !String(courseId).trim()) {
        return res.status(400).json({ success: false, error: '请填写课程 ID（course_id）' })
      }
      const codes = await createCourseCodes({
        courseId: String(courseId).trim(),
        count,
        days,
        remark
      })
      return res.status(200).json({ success: true, codes })
    }

    if (req.method === 'DELETE') {
      const { id } = req.body || {}
      if (!id) return res.status(400).json({ success: false, error: '缺少兑换码记录 ID' })
      await revokeCourseCode(id)
      return res.status(200).json({ success: true, message: '兑换码已作废' })
    }

    return res.status(405).json({ success: false, error: '不支持的请求方法' })
  } catch (error) {
    console.error('[AdminCourseCodes] 异常:', error)
    return res.status(500).json({ success: false, error: error.message || '操作失败' })
  }
}

export default withSecurity(handler, { rateLimit: { limit: 30, windowMs: 60000 } })
