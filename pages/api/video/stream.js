/**
 * 课程视频流代理 API（支持方案 A 单视频与方案 B 私有子页多视频按 lessonIndex 代理）
 * GET /api/video/stream?token=<短时播放令牌>
 * 验令牌后按 postId 与 lessonIndex 在服务端重新解析私有视频块，
 * 校验本人登录态 Cookie（防无痕窗口或转发盗链），
 * 用 Notion 集成取临时文件地址并代理转发（支持 Range 拖动），
 * 浏览器永远看不到 Notion 源地址。
 */
import { Readable } from 'stream'
import { resolveCoursePlaylist } from '@/lib/course/coursePlaylist'
import { verifyPlaybackToken } from '@/lib/course/playbackToken'
import { getCourseConfigByPostId, getMemberTokenFromRequest } from '@/lib/course/serverCourse'
import { verifyMemberToken } from '@/lib/member/auth'
import { getNotionClient } from '@/lib/member/notion'

export const config = {
  api: {
    responseLimit: false
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ success: false, error: '仅支持 GET 请求' })
  }

  const payload = verifyPlaybackToken(req.query.token)
  if (!payload) {
    return res.status(403).json({ success: false, error: '播放令牌无效或已过期，请刷新页面重试' })
  }

  try {
    const course = await getCourseConfigByPostId(payload.postId)
    if (!course || course.courseId !== payload.courseId || !course.videoBlockId) {
      return res.status(403).json({ success: false, error: '课程配置已变更，请刷新页面重试' })
    }

    const client = getNotionClient()
    if (!client) {
      return res.status(500).json({ success: false, error: '未配置 Notion 集成 Token' })
    }

    // 具名学员令牌在拉取 Notion 视频块前即先校验本人 member_token Cookie，
    // 防止将播放链接复制到无痕窗口或转发他人，同时避免无效盗链消耗 Notion API 配额。
    const isTrialToken = String(payload.sub).trim() === 'trial'
    if (!isTrialToken) {
      const memberToken = getMemberTokenFromRequest(req)
      const memberPayload = memberToken ? verifyMemberToken(memberToken) : null
      if (
        !memberPayload?.username ||
        String(memberPayload.username).trim() !== String(payload.sub).trim()
      ) {
        return res.status(403).json({
          success: false,
          error: '播放链接仅限本人当前登录会话观看，请返回课程页登录后播放'
        })
      }
    }

    // 解析目标节次视频块 ID（单视频直接返回索引 0，方案 B 私有子页返回对应第 lessonIndex 节）
    const lessonIndex = Number.isInteger(payload.lessonIndex) ? payload.lessonIndex : 0
    const { lessons } = await resolveCoursePlaylist(course, client)
    const targetLesson = lessons[lessonIndex]
    if (!targetLesson || !targetLesson.videoBlockId) {
      return res.status(404).json({ success: false, error: '未找到对应节次的视频块' })
    }

    // 游客试看令牌必须复核当前节次确实开启了试看标记
    const effectiveTrial = Boolean(course.trial || targetLesson.trial)
    if (isTrialToken && !effectiveTrial) {
      return res.status(403).json({
        success: false,
        error: '播放链接仅限本人当前登录会话观看，请返回课程页登录后播放'
      })
    }

    const block = await client.blocks.retrieve({ block_id: targetLesson.videoBlockId })
    const fileUrl = block?.video?.file?.url
    if (block?.type !== 'video' || !fileUrl) {
      return res.status(404).json({ success: false, error: '视频文件不存在或不是上传视频块' })
    }

    const upstreamHeaders = {}
    if (req.headers.range) upstreamHeaders.Range = req.headers.range

    const upstream = await fetch(fileUrl, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: upstreamHeaders
    })

    if (!upstream.ok && upstream.status !== 206) {
      return res.status(502).json({ success: false, error: '视频源暂时不可用，请稍后再试' })
    }

    res.statusCode = upstream.status
    const passthrough = [
      'content-type',
      'content-length',
      'content-range',
      'accept-ranges',
      'etag',
      'last-modified'
    ]
    passthrough.forEach(name => {
      const value = upstream.headers.get(name)
      if (value) res.setHeader(name, value)
    })
    if (!upstream.headers.get('accept-ranges')) {
      res.setHeader('Accept-Ranges', 'bytes')
    }
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Content-Disposition', 'inline')
    res.setHeader('X-Content-Type-Options', 'nosniff')

    if (req.method === 'HEAD' || !upstream.body) {
      return res.end()
    }

    const nodeStream = Readable.fromWeb(upstream.body)
    nodeStream.on('error', err => {
      console.error('[VideoStream] 转发中断:', err.message)
      if (!res.writableEnded) res.end()
    })
    req.on('close', () => nodeStream.destroy())
    nodeStream.pipe(res)
  } catch (error) {
    console.error('[VideoStream] 代理异常:', error)
    if (!res.headersSent) {
      return res.status(500).json({ success: false, error: '视频播放失败，请稍后再试' })
    }
    if (!res.writableEnded) res.end()
  }
}
