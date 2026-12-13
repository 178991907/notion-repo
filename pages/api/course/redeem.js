/**
 * 课程兑换码核销 API
 * POST /api/course/redeem  { code: string }
 * 必须登录；兑换码一次性核销，授权绑定当前账号。
 */
import { getCurrentMember } from '@/lib/course/serverCourse'
import { redeemCourseCode } from '@/lib/course/notionCourse'
import { withSecurity } from '@/lib/middleware/withSecurity'

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: '仅支持 POST 请求' })
  }

  try {
    const member = await getCurrentMember(req)
    if (!member) {
      return res.status(401).json({ success: false, error: '请先登录账号再兑换' })
    }

    const result = await redeemCourseCode({
      code: req.body?.code,
      username: member.username
    })

    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error, alreadyGranted: Boolean(result.alreadyGranted) })
    }

    return res.status(200).json({
      success: true,
      message: '兑换成功，课程已解锁',
      courseId: result.courseId,
      expireDate: result.expireDate
    })
  } catch (error) {
    console.error('[CourseRedeem] 兑换异常:', error)
    return res.status(500).json({ success: false, error: '兑换失败，请稍后再试' })
  }
}

export default withSecurity(handler, { rateLimit: { limit: 10, windowMs: 300000 } })
