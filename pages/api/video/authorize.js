/**
 * 课程视频播放授权 API
 * POST /api/video/authorize  { postId: string }
 * 服务端回查会员状态/等级/到期 + 课程配置 + 单独授权，
 * 通过后签发 10 分钟播放令牌。绝不信任前端传入的 course/video 标识。
 */
import { canWatchCourse } from '@/lib/course/entitlement'
import { findGrants } from '@/lib/course/notionCourse'
import { signPlaybackToken, PLAYBACK_TOKEN_TTL_SECONDS } from '@/lib/course/playbackToken'
import { getCourseConfigByPostId, getCurrentMember } from '@/lib/course/serverCourse'
import { withSecurity } from '@/lib/middleware/withSecurity'

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: '仅支持 POST 请求' })
  }

  try {
    const course = await getCourseConfigByPostId(req.body?.postId)
    if (!course) {
      return res.status(404).json({ success: false, error: '未找到课程配置' })
    }
    if (!course.videoBlockId) {
      return res.status(404).json({ success: false, error: '该节课尚未配置视频' })
    }

    const member = await getCurrentMember(req)
    const grants = member ? await findGrants(member.username, course.courseId) : []
    const decision = canWatchCourse({ member, course, grants })

    if (!decision.allowed) {
      const statusCode = decision.reason === 'not_logged_in' ? 401 : 403
      return res.status(statusCode).json({
        success: false,
        allowed: false,
        reason: decision.reason,
        error:
          decision.reason === 'not_logged_in'
            ? '请先登录后观看'
            : '你尚未获得该课程授权'
      })
    }

    const username = member?.username || 'trial'
    const token = signPlaybackToken({
      username,
      courseId: course.courseId,
      postId: course.postId
    })

    return res.status(200).json({
      success: true,
      allowed: true,
      reason: decision.reason,
      username,
      streamUrl: `/api/video/stream?token=${encodeURIComponent(token)}`,
      expiresIn: PLAYBACK_TOKEN_TTL_SECONDS
    })
  } catch (error) {
    console.error('[VideoAuthorize] 授权异常:', error)
    return res.status(500).json({ success: false, error: '播放授权失败，请稍后再试' })
  }
}

export default withSecurity(handler, { rateLimit: { limit: 60, windowMs: 60000 } })
