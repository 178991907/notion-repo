/**
 * 课程授权状态 API
 * GET /api/course/status?postId=<文章页面ID>
 * 服务端按 postId 解析课程配置并回查会员与授权，只返回展示状态，
 * 不返回 video_block_id 与任何源地址。
 */
import { canWatchCourse } from '@/lib/course/entitlement'
import { findGrants } from '@/lib/course/notionCourse'
import { getCourseConfigByPostId, getCurrentMember } from '@/lib/course/serverCourse'
import { normalizeMemberLevel } from '@/lib/member/auth'

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, error: '仅支持 GET 请求' })
  }

  try {
    const course = await getCourseConfigByPostId(req.query.postId)
    if (!course) {
      return res.status(404).json({ success: false, error: '未找到课程配置' })
    }

    const member = await getCurrentMember(req)
    const grants = member ? await findGrants(member.username, course.courseId) : []
    const decision = canWatchCourse({ member, course, grants })

    return res.status(200).json({
      success: true,
      course: {
        courseId: course.courseId,
        includedLevel: course.includedLevel,
        coursePrice: course.coursePrice,
        trial: course.trial,
        hasVideo: Boolean(course.videoBlockId)
      },
      isLoggedIn: Boolean(member),
      member: member
        ? { username: member.username, level: normalizeMemberLevel(member.level) }
        : null,
      allowed: decision.allowed,
      reason: decision.reason
    })
  } catch (error) {
    console.error('[CourseStatus] 查询异常:', error)
    return res.status(500).json({ success: false, error: '课程状态查询失败，请稍后再试' })
  }
}
