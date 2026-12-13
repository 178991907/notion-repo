/**
 * 网课选集解析引擎单元测试（方案 A 同系列多篇 + 方案 B 私有子页多视频 + 课程中心聚合）
 */
jest.mock('@/lib/db/notion/postDatabaseResolver', () => ({
  resolvePostDatabaseId: jest.fn()
}))

jest.mock('@/lib/member/notion', () => ({
  getNotionClient: jest.fn()
}))

import { resolvePostDatabaseId } from '@/lib/db/notion/postDatabaseResolver'
import {
  aggregateCourseCatalog,
  buildClientPlaylist,
  clearCoursePlaylistCache,
  extractLessonNumber,
  extractNotionId,
  extractPlaylistFromChildBlocks,
  getCourseSeriesLessons,
  parseVideoSpec,
  resolveCoursePlaylist,
  sortCourseLessons
} from '@/lib/course/coursePlaylist'

describe('网课选集解析引擎（方案 A + 方案 B）', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    clearCoursePlaylistCache()
  })

  it('extractNotionId 支持纯 UUID、32 位无连字符 ID 与 Notion 复制块链接', () => {
    expect(extractNotionId('4359622a-6d18-809f-84bb-e74ae94b1322')).toBe(
      '4359622a-6d18-809f-84bb-e74ae94b1322'
    )
    expect(extractNotionId('4359622a6d18809f84bbe74ae94b1322')).toBe(
      '4359622a-6d18-809f-84bb-e74ae94b1322'
    )
    expect(
      extractNotionId(
        'https://www.notion.so/p/4359622a6d18804eb8acf35122262b22#4359622a6d18809f84bbe74ae94b1322'
      )
    ).toBe('4359622a-6d18-809f-84bb-e74ae94b1322')
  })

  it('parseVideoSpec 支持多行自定义标题、块 ID 与试看标记解析', () => {
    const raw = [
      '第1节 导学（试看）|4359622a6d18809f84bbe74ae94b1322',
      '第2节 实战演练|4359622a6d18809f84bbe74ae94b1399'
    ].join('\n')
    const items = parseVideoSpec(raw)
    expect(items).toHaveLength(2)
    expect(items[0]).toEqual({
      videoBlockId: '4359622a-6d18-809f-84bb-e74ae94b1322',
      title: '第1节 导学（试看）',
      trial: true
    })
    expect(items[1]).toEqual({
      videoBlockId: '4359622a-6d18-809f-84bb-e74ae94b1399',
      title: '第2节 实战演练',
      trial: false
    })
  })

  it('方案 B：从私有视频子页面子块自动提取多节上传视频与紧邻标题并识别试看', () => {
    const blocks = [
      {
        id: 'h1',
        type: 'heading_2',
        heading_2: { rich_text: [{ plain_text: '第 1 节：开营导学（免费试看）' }] }
      },
      {
        id: 'vid-1',
        type: 'video',
        video: { type: 'file', file: { url: 'https://s3.invalid/1.mp4' }, caption: [] }
      },
      {
        id: 'vid-external',
        type: 'video',
        video: { type: 'external', external: { url: 'https://youtube.com/xxx' }, caption: [] }
      },
      {
        id: 'p2',
        type: 'paragraph',
        paragraph: { rich_text: [{ plain_text: '第 2 节：CVC 积木咬合实操' }] }
      },
      {
        id: 'vid-2',
        type: 'video',
        video: { type: 'file', file: { url: 'https://s3.invalid/2.mp4' }, caption: [] }
      }
    ]

    const lessons = extractPlaylistFromChildBlocks(blocks)
    expect(lessons).toHaveLength(2)
    expect(lessons[0]).toEqual({
      index: 0,
      videoBlockId: 'vid-1',
      title: '第 1 节：开营导学（免费试看）',
      trial: true
    })
    expect(lessons[1]).toEqual({
      index: 1,
      videoBlockId: 'vid-2',
      title: '第 2 节：CVC 积木咬合实操',
      trial: false
    })
  })

  it('方案 B：resolveCoursePlaylist 识别 child_page 并自动扫描子块，buildClientPlaylist 不泄露 videoBlockId', async () => {
    const mockClient = {
      blocks: {
        retrieve: jest.fn().mockResolvedValue({
          id: '4359622a-6d18-804e-b8ac-f35122262b22',
          type: 'child_page',
          has_children: true
        }),
        children: {
          list: jest.fn().mockResolvedValue({
            has_more: false,
            results: [
              {
                id: 't1',
                type: 'heading_3',
                heading_3: { rich_text: [{ plain_text: '01 课程介绍【试看】' }] }
              },
              {
                id: 'secret-v1',
                type: 'video',
                video: { type: 'file', file: { url: 'https://s3.invalid/v1.mp4' }, caption: [] }
              },
              {
                id: 't2',
                type: 'heading_3',
                heading_3: { rich_text: [{ plain_text: '02 核心方法论' }] }
              },
              {
                id: 'secret-v2',
                type: 'video',
                video: { type: 'file', file: { url: 'https://s3.invalid/v2.mp4' }, caption: [] }
              }
            ]
          })
        }
      }
    }

    const course = {
      postId: 'post-b',
      courseId: 'camp-b',
      includedLevel: null,
      trial: false,
      videoBlockId: '4359622a-6d18-804e-b8ac-f35122262b22'
    }

    const resolved = await resolveCoursePlaylist(course, mockClient)
    expect(resolved.mode).toBe('private_page')
    expect(resolved.lessons).toHaveLength(2)

    // 未登录游客：第 1 节试看可看，第 2 节付费被拦截，且结果绝不含 secret-v1 / secret-v2
    const guestList = buildClientPlaylist(resolved.lessons, {
      member: null,
      course,
      grants: []
    })
    expect(guestList[0]).toMatchObject({ index: 0, trial: true, allowed: true, reason: 'trial' })
    expect(guestList[1]).toMatchObject({
      index: 1,
      trial: false,
      allowed: false,
      reason: 'not_logged_in'
    })
    expect(JSON.stringify(guestList)).not.toContain('secret-v')
    expect(JSON.stringify(guestList)).not.toContain('videoBlockId')
  })

  it('方案 A：extractLessonNumber 与 sortCourseLessons 按自然数字序号排序（第2节排在第10节之前）', () => {
    expect(extractLessonNumber('第10节：终极复习')).toBe(10)
    expect(extractLessonNumber('第2节：字母发音')).toBe(2)
    expect(extractLessonNumber('01. 开篇导学')).toBe(1)

    const sorted = sortCourseLessons([
      { title: '第10节：终极复习', lessonOrder: null },
      { title: '第2节：字母发音', lessonOrder: null },
      { title: '第1节：开篇导学', lessonOrder: null }
    ])
    expect(sorted.map(i => i.title)).toEqual([
      '第1节：开篇导学',
      '第2节：字母发音',
      '第10节：终极复习'
    ])
  })

  it('方案 A：getCourseSeriesLessons 仅返回 Published 文章并标记当前课时，不返回 videoBlockId', async () => {
    resolvePostDatabaseId.mockResolvedValue('db-posts')
    const mockClient = {
      databases: {
        retrieve: jest.fn().mockResolvedValue({
          properties: {
            title: { type: 'title' },
            slug: { type: 'rich_text' },
            status: { type: 'select' },
            course_id: { type: 'rich_text' },
            trial: { type: 'checkbox' },
            video_block_id: { type: 'rich_text' },
            included_level: { type: 'select' }
          }
        }),
        query: jest.fn().mockResolvedValue({
          has_more: false,
          results: [
            {
              id: 'p-2',
              created_time: '2026-12-14T02:00:00Z',
              properties: {
                title: { type: 'title', title: [{ plain_text: '第2节：核心训练' }] },
                slug: { type: 'rich_text', rich_text: [{ plain_text: 'c1-l2' }] },
                status: { type: 'select', select: { name: 'Published' } },
                course_id: { type: 'rich_text', rich_text: [{ plain_text: 'c1' }] },
                trial: { type: 'checkbox', checkbox: false },
                video_block_id: { type: 'rich_text', rich_text: [{ plain_text: 'secret-blk-2' }] },
                included_level: { type: 'select', select: { name: '无' } }
              }
            },
            {
              id: 'p-1',
              created_time: '2026-12-14T01:00:00Z',
              properties: {
                title: { type: 'title', title: [{ plain_text: '第1节：先导课' }] },
                slug: { type: 'rich_text', rich_text: [{ plain_text: 'c1-l1' }] },
                status: { type: 'select', select: { name: 'Published' } },
                course_id: { type: 'rich_text', rich_text: [{ plain_text: 'c1' }] },
                trial: { type: 'checkbox', checkbox: true },
                video_block_id: { type: 'rich_text', rich_text: [{ plain_text: 'secret-blk-1' }] },
                included_level: { type: 'select', select: { name: '无' } }
              }
            },
            {
              id: 'p-draft',
              created_time: '2026-12-14T03:00:00Z',
              properties: {
                title: { type: 'title', title: [{ plain_text: '第3节：草稿课' }] },
                slug: { type: 'rich_text', rich_text: [{ plain_text: 'c1-l3' }] },
                status: { type: 'select', select: { name: 'Draft' } },
                course_id: { type: 'rich_text', rich_text: [{ plain_text: 'c1' }] }
              }
            }
          ]
        })
      }
    }

    const list = await getCourseSeriesLessons('c1', 'p-2', mockClient)
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ postId: 'p-1', trial: true, isCurrent: false })
    expect(list[1]).toMatchObject({ postId: 'p-2', trial: false, isCurrent: true })
    expect(JSON.stringify(list)).not.toContain('secret-blk')
  })

  it('aggregateCourseCatalog 为课程中心正确聚合多篇与单页课程卡片', () => {
    const catalog = aggregateCourseCatalog([
      {
        id: 'a2',
        slug: 'a-2',
        title: '第2节：进阶实战',
        course_id: 'course-a',
        course_price: '¥199',
        included_level: null,
        trial: false,
        publishDay: '2026-12-14'
      },
      {
        id: 'a1',
        slug: 'a-1',
        title: '第1节：零基础入门',
        course_id: 'course-a',
        course_price: '¥199',
        included_level: null,
        trial: true,
        publishDay: '2026-12-13'
      },
      {
        id: 'normal-blog',
        slug: 'hello',
        title: '普通文章',
        course_id: ''
      }
    ])

    expect(catalog).toHaveLength(1)
    expect(catalog[0]).toMatchObject({
      courseId: 'course-a',
      title: '第1节：零基础入门',
      lessonCount: 2,
      coursePrice: '¥199',
      hasTrial: true
    })
    expect(catalog[0].lessons.map(l => l.id)).toEqual(['a1', 'a2'])
  })
})
