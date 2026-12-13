/**
 * 课程视频流代理 API
 * GET /api/video/stream?token=<短时播放令牌>
 * 验令牌后按 postId 在服务端重新解析私有视频块，
 * 用 Notion 集成取临时文件地址并代理转发（支持 Range 拖动），
 * 浏览器永远看不到 Notion 源地址。
 */
import { Readable } from 'stream'
import { verifyPlaybackToken } from '@/lib/course/playbackToken'
import { getCourseConfigByPostId } from '@/lib/course/serverCourse'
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

    const block = await client.blocks.retrieve({ block_id: course.videoBlockId })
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
