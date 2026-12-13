/**
 * 后台课程与学员选项聚合服务及 API 单元测试
 */
jest.mock('@/lib/db/notion/postDatabaseResolver', () => ({
  resolvePostDatabaseId: jest.fn()
}))

jest.mock('@/lib/member/notion', () => ({
  getNotionClient: jest.fn(),
  listMembers: jest.fn()
}))

jest.mock('@/lib/course/notionCourse', () => ({
  listCourseCodes: jest.fn(),
  listGrants: jest.fn()
}))

jest.mock('@/lib/admin/auth', () => ({
  verifyRequestToken: jest.fn()
}))

import { resolvePostDatabaseId } from '@/lib/db/notion/postDatabaseResolver'
import { getNotionClient, listMembers } from '@/lib/member/notion'
import { listCourseCodes, listGrants } from '@/lib/course/notionCourse'
import { verifyRequestToken } from '@/lib/admin/auth'
import {
  listCoursesFromNotion,
  mergeCourseCandidates,
  listAdminCourseOptions
} from '@/lib/course/courseOptions'
import handler from '@/pages/api/admin/course-options'

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader: jest.fn((k, v) => {
      res.headers[k] = v
    }),
    status: jest.fn(code => {
      res.statusCode = code
      return res
    }),
    json: jest.fn(data => {
      res.body = data
      return res
    }),
    end: jest.fn()
  }
  return res
}

describe('后台课程与学员选项聚合', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('按 course_id 聚合多节课程去重，忽略无 course_id 普通文章且不暴露 video_block_id', async () => {
    resolvePostDatabaseId.mockResolvedValue('post-db-1')

    const mockClient = {
      databases: {
        retrieve: jest.fn().mockResolvedValue({
          properties: {
            title: { type: 'title' },
            course_id: { type: 'rich_text' },
            included_level: { type: 'select' },
            course_price: { type: 'rich_text' },
            status: { type: 'select' },
            video_block_id: { type: 'rich_text' }
          }
        }),
        query: jest.fn().mockResolvedValue({
          has_more: false,
          results: [
            {
              id: 'p1',
              properties: {
                title: { type: 'title', title: [{ plain_text: '自然拼读第1节' }] },
                course_id: { type: 'rich_text', rich_text: [{ plain_text: 'phonics-01' }] },
                included_level: { type: 'select', select: { name: '无' } },
                course_price: { type: 'rich_text', rich_text: [{ plain_text: '¥199' }] },
                status: { type: 'select', select: { name: 'Published' } },
                video_block_id: { type: 'rich_text', rich_text: [{ plain_text: 'secret-video-block-1' }] }
              }
            },
            {
              id: 'p2',
              properties: {
                title: { type: 'title', title: [{ plain_text: '自然拼读第2节' }] },
                course_id: { type: 'rich_text', rich_text: [{ plain_text: 'phonics-01' }] },
                included_level: { type: 'select', select: { name: '无' } },
                course_price: { type: 'rich_text', rich_text: [{ plain_text: '¥199' }] },
                status: { type: 'select', select: { name: 'Published' } },
                video_block_id: { type: 'rich_text', rich_text: [{ plain_text: 'secret-video-block-2' }] }
              }
            },
            {
              id: 'p3',
              properties: {
                title: { type: 'title', title: [{ plain_text: '普通免费博客文章' }] },
                course_id: { type: 'rich_text', rich_text: [] }
              }
            }
          ]
        })
      }
    }

    const courses = await listCoursesFromNotion(mockClient)
    expect(courses).toHaveLength(1)
    expect(courses[0]).toEqual({
      courseId: 'phonics-01',
      title: '自然拼读第1节',
      titles: ['自然拼读第1节', '自然拼读第2节'],
      lessonCount: 2,
      includedLevel: null,
      coursePrice: '¥199',
      statuses: ['Published']
    })
    expect(JSON.stringify(courses)).not.toContain('secret-video-block')
  })

  it('合并文章库与历史授权/兑换码课程 ID，且不覆盖已有文章库课程信息', () => {
    const merged = mergeCourseCandidates(
      [{ courseId: 'test-course-001', title: '测试课', lessonCount: 1, includedLevel: null, coursePrice: '¥99' }],
      [{ courseId: 'test-course-001' }, { courseId: 'presale-002' }],
      [{ courseId: 'legacy-003' }]
    )
    expect(merged.map(c => c.courseId)).toEqual(['legacy-003', 'presale-002', 'test-course-001'])
    expect(merged.find(c => c.courseId === 'test-course-001').title).toBe('测试课')
    expect(merged.find(c => c.courseId === 'presale-002').lessonCount).toBe(0)
  })

  it('listAdminCourseOptions 返回脱敏学员列表且过滤密码字段', async () => {
    getNotionClient.mockReturnValue(null)
    listCourseCodes.mockResolvedValue([{ courseId: 'test-course-001' }])
    listGrants.mockResolvedValue([])
    listMembers.mockResolvedValue([
      { id: 'm1', username: 'terry', level: 'SVIP', status: 'Active', password: 'should_never_leak' },
      { id: 'm2', username: 'student_a', level: '', status: 'Active', password: 'hashed_password' }
    ])

    const result = await listAdminCourseOptions()
    expect(result.courses.map(c => c.courseId)).toEqual(['test-course-001'])
    expect(result.members).toEqual([
      { username: 'student_a', level: 'Normal', status: 'Active', expireDate: null },
      { username: 'terry', level: 'SVIP', status: 'Active', expireDate: null }
    ])
    expect(JSON.stringify(result)).not.toContain('should_never_leak')
    expect(JSON.stringify(result)).not.toContain('hashed_password')
  })

  it('API 未通过管理员鉴权时返回 401', async () => {
    verifyRequestToken.mockReturnValue(false)
    const req = { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } }
    const res = createMockRes()
    await handler(req, res)
    expect(res.statusCode).toBe(401)
    expect(res.body.success).toBe(false)
  })

  it('API 管理员鉴权通过后返回课程与学员选项', async () => {
    verifyRequestToken.mockReturnValue(true)
    getNotionClient.mockReturnValue(null)
    listCourseCodes.mockResolvedValue([{ courseId: 'test-course-001' }])
    listGrants.mockResolvedValue([])
    listMembers.mockResolvedValue([{ username: 'xiaoxiao', level: 'VIP', status: 'Active' }])

    const req = { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } }
    const res = createMockRes()
    await handler(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.success).toBe(true)
    expect(res.body.courses).toHaveLength(1)
    expect(res.body.members[0].username).toBe('xiaoxiao')
  })
})
