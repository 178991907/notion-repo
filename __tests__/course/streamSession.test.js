/**
 * 受保护视频流会话绑定校验单元测试（防复制到无痕窗口或转发他人播放）
 */
jest.mock('@/lib/course/serverCourse', () => ({
  getCourseConfigByPostId: jest.fn(),
  getMemberTokenFromRequest: jest.fn(req => {
    const cookies = req.headers?.cookie || ''
    const match = cookies.match(/(?:^|;\s*)member_token=([^;]+)/)
    return match ? decodeURIComponent(match[1]) : null
  })
}))

jest.mock('@/lib/member/notion', () => ({
  getNotionClient: jest.fn()
}))

import { signPlaybackToken } from '@/lib/course/playbackToken'
import { signMemberToken } from '@/lib/member/auth'
import { clearCoursePlaylistCache } from '@/lib/course/coursePlaylist'
import { getCourseConfigByPostId } from '@/lib/course/serverCourse'
import { getNotionClient } from '@/lib/member/notion'
import handler from '@/pages/api/video/stream'

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    headersSent: false,
    writableEnded: false,
    setHeader: jest.fn((k, v) => {
      res.headers[k] = v
    }),
    status: jest.fn(code => {
      res.statusCode = code
      return res
    }),
    json: jest.fn(data => {
      res.body = data
      res.writableEnded = true
      return res
    }),
    end: jest.fn(() => {
      res.writableEnded = true
    })
  }
  return res
}

describe('受保护视频流会话绑定校验', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    clearCoursePlaylistCache()
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 206,
      headers: new Map([
        ['content-type', 'video/mp4'],
        ['accept-ranges', 'bytes'],
        ['content-range', 'bytes 0-1023/2048']
      ]),
      body: null
    })
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  it('非试看课复制到无痕窗口（无 member_token Cookie）立即返回 403 且不拉取 Notion 视频块', async () => {
    const token = signPlaybackToken({
      username: 'student1',
      courseId: 'test-course-001',
      postId: 'post-001'
    })
    getCourseConfigByPostId.mockResolvedValue({
      postId: 'post-001',
      courseId: 'test-course-001',
      trial: false,
      videoBlockId: 'video-blk-1'
    })
    const retrieveMock = jest.fn()
    getNotionClient.mockReturnValue({ blocks: { retrieve: retrieveMock } })

    const req = { method: 'HEAD', query: { token }, headers: {}, on: jest.fn() }
    const res = createMockRes()
    await handler(req, res)

    expect(res.statusCode).toBe(403)
    expect(res.body.error).toContain('仅限本人当前登录会话观看')
    expect(retrieveMock).not.toHaveBeenCalled()
  })

  it('非试看课携带他人账号的 member_token Cookie 返回 403', async () => {
    const token = signPlaybackToken({
      username: 'student1',
      courseId: 'test-course-001',
      postId: 'post-001'
    })
    const otherCookie = signMemberToken({ username: 'other_user', level: 'Normal' })
    getCourseConfigByPostId.mockResolvedValue({
      postId: 'post-001',
      courseId: 'test-course-001',
      trial: false,
      videoBlockId: 'video-blk-1'
    })

    const req = {
      method: 'HEAD',
      query: { token },
      headers: { cookie: `member_token=${otherCookie}` },
      on: jest.fn()
    }
    const res = createMockRes()
    await handler(req, res)

    expect(res.statusCode).toBe(403)
  })

  it('非试看课携带本人 member_token Cookie 正常放行代理播放', async () => {
    const token = signPlaybackToken({
      username: 'student1',
      courseId: 'test-course-001',
      postId: 'post-001'
    })
    const selfCookie = signMemberToken({ username: 'student1', level: 'Normal' })
    getCourseConfigByPostId.mockResolvedValue({
      postId: 'post-001',
      courseId: 'test-course-001',
      trial: false,
      videoBlockId: '4359622a-6d18-809f-84bb-e74ae94b1322'
    })
    getNotionClient.mockReturnValue({
      blocks: {
        retrieve: jest.fn().mockResolvedValue({
          id: '4359622a-6d18-809f-84bb-e74ae94b1322',
          type: 'video',
          video: { file: { url: 'https://example.invalid/video.mp4' } }
        })
      }
    })

    const req = {
      method: 'HEAD',
      query: { token },
      headers: { cookie: `member_token=${selfCookie}`, range: 'bytes=0-1023' },
      on: jest.fn()
    }
    const res = createMockRes()
    await handler(req, res)

    expect(res.statusCode).toBe(206)
    expect(res.headers['Cache-Control']).toBe('private, no-store')
  })

  it('试看课游客播放令牌（trial）无 Cookie 仍可正常播放', async () => {
    const token = signPlaybackToken({
      username: 'trial',
      courseId: 'test-course-001',
      postId: 'post-trial'
    })
    getCourseConfigByPostId.mockResolvedValue({
      postId: 'post-trial',
      courseId: 'test-course-001',
      trial: true,
      videoBlockId: '4359622a-6d18-809f-84bb-e74ae94b1333'
    })
    getNotionClient.mockReturnValue({
      blocks: {
        retrieve: jest.fn().mockResolvedValue({
          id: '4359622a-6d18-809f-84bb-e74ae94b1333',
          type: 'video',
          video: { file: { url: 'https://example.invalid/trial.mp4' } }
        })
      }
    })

    const req = { method: 'HEAD', query: { token }, headers: {}, on: jest.fn() }
    const res = createMockRes()
    await handler(req, res)

    expect(res.statusCode).toBe(206)
  })

  it('方案 B 多视频私有子页面：按 lessonIndex=1 精准代理第 2 节视频块', async () => {
    const token = signPlaybackToken({
      username: 'student1',
      courseId: 'camp-b',
      postId: 'post-b',
      lessonIndex: 1
    })
    const selfCookie = signMemberToken({ username: 'student1', level: 'Normal' })
    const privatePageId = '4359622a-6d18-804e-b8ac-f35122262b22'
    const v1 = '4359622a-6d18-809f-84bb-e74ae94b0001'
    const v2 = '4359622a-6d18-809f-84bb-e74ae94b0002'

    getCourseConfigByPostId.mockResolvedValue({
      postId: 'post-b',
      courseId: 'camp-b',
      trial: false,
      videoBlockId: privatePageId
    })
    const retrieveMock = jest.fn(async ({ block_id }) => {
      if (block_id === privatePageId) {
        return { id: privatePageId, type: 'child_page', has_children: true }
      }
      return {
        id: block_id,
        type: 'video',
        video: { file: { url: `https://example.invalid/${block_id}.mp4` } }
      }
    })
    getNotionClient.mockReturnValue({
      blocks: {
        retrieve: retrieveMock,
        children: {
          list: jest.fn().mockResolvedValue({
            has_more: false,
            results: [
              { id: v1, type: 'video', video: { type: 'file', file: { url: 'https://s3/1.mp4' }, caption: [] } },
              { id: v2, type: 'video', video: { type: 'file', file: { url: 'https://s3/2.mp4' }, caption: [] } }
            ]
          })
        }
      }
    })

    const req = {
      method: 'HEAD',
      query: { token },
      headers: { cookie: `member_token=${selfCookie}` },
      on: jest.fn()
    }
    const res = createMockRes()
    await handler(req, res)

    expect(res.statusCode).toBe(206)
    expect(global.fetch).toHaveBeenCalledWith(
      `https://example.invalid/${v2}.mp4`,
      expect.objectContaining({ method: 'HEAD' })
    )
  })
})
