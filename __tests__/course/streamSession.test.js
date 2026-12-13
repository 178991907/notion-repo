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
      videoBlockId: 'video-blk-1'
    })
    getNotionClient.mockReturnValue({
      blocks: {
        retrieve: jest.fn().mockResolvedValue({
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
      videoBlockId: 'video-blk-trial'
    })
    getNotionClient.mockReturnValue({
      blocks: {
        retrieve: jest.fn().mockResolvedValue({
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
})
