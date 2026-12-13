/**
 * 课程授权状态 API（同时支持方案 A 同系列多篇目录 + 方案 B 单页多视频选集）
 * GET /api/course/status?postId=<文章页面ID>
 * 服务端按 postId 解析课程配置并回查会员与授权，只返回展示状态与脱敏目录，
 * 绝不返回 video_block_id 与任何源地址。
 */
import { canWatchCourse } from '@/lib/course/entitlement'
import {
  buildClientPlaylist,
  getCourseSeriesLessons,
  resolveCoursePlaylist
} from '@/lib/course/coursePlaylist'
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
    const [grants, playlistResult, rawSeriesLessons] = await Promise.all([
      member ? findGrants(member.username, course.courseId) : Promise.resolve([]),
      resolveCoursePlaylist(course).catch(err => {
        console.warn('[CourseStatus] 解析页内视频选集异常:', err.message)
        return { mode: 'none', lessons: [] }
      }),
      getCourseSeriesLessons(course.courseId, course.postId).catch(err => {
        console.warn('[CourseStatus] 查询同系列课时异常:', err.message)
        return []
      })
    ])

    const decision = canWatchCourse({ member, course, grants })
    const playlist = buildClientPlaylist(playlistResult.lessons, {
      member,
      course,
      grants
    })

    // 方案 A：为同系列每篇文章计算当前用户的可看/试看状态（不含 videoBlockId）
    const seriesLessons = rawSeriesLessons.map(item => {
      const itemDecision = canWatchCourse({
        member,
        course: {
          ...course,
          includedLevel: item.includedLevel ?? course.includedLevel,
          trial: Boolean(item.trial)
        },
        grants
      })
      return {
        index: item.index,
        postId: item.postId,
        title: item.title,
        url: item.url,
        trial: Boolean(item.trial),
        hasVideo: Boolean(item.hasVideo),
        isCurrent: Boolean(item.isCurrent),
        allowed: itemDecision.allowed,
        reason: itemDecision.reason
      }
    })

    return res.status(200).json({
      success: true,
      course: {
        courseId: course.courseId,
        title: course.title || '',
        includedLevel: course.includedLevel,
        coursePrice: course.coursePrice,
        trial: course.trial,
        hasVideo: playlist.length > 0 || Boolean(course.videoBlockId),
        playlistMode: playlistResult.mode,
        videoCount: playlist.length
      },
      isLoggedIn: Boolean(member),
      member: member
        ? { username: member.username, level: normalizeMemberLevel(member.level) }
        : null,
      allowed: decision.allowed,
      reason: decision.reason,
      playlist,
      seriesLessons
    })
  } catch (error) {
    console.error('[CourseStatus] 查询异常:', error)
    return res.status(500).json({ success: false, error: '课程状态查询失败，请稍后再试' })
  }
}
