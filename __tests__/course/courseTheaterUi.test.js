/**
 * 网课剧场选集组件（方案 A + 方案 B）前端交互单元测试
 */
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

jest.mock('next/router', () => ({
  useRouter: () => ({ push: jest.fn(), asPath: '/article/camp-01' })
}))

jest.mock('@/hooks/useMember', () => ({
  useMember: () => ({
    isLoggedIn: false,
    member: null,
    loading: false,
    openAuthModal: jest.fn()
  })
}))

jest.mock('@/components/ProtectedVideo', () => ({
  __esModule: true,
  default: ({ postId, lessonIndex, username }) => (
    <div data-testid='mock-protected-video'>
      播放器:{postId}:节次{lessonIndex}:用户{username}
    </div>
  )
}))

import { CourseSection } from '@/themes/heo/components/CourseSection'

describe('CourseSection 网课剧场选集模式', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('方案 B 多视频选集：默认定位到试看节播放，点击付费节切换为锁卡片，再切回试看节恢复播放', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        course: {
          courseId: 'camp-b',
          includedLevel: null,
          coursePrice: '¥99',
          trial: false,
          hasVideo: true,
          playlistMode: 'private_page',
          videoCount: 2
        },
        isLoggedIn: false,
        member: null,
        allowed: false,
        reason: 'not_logged_in',
        playlist: [
          { index: 0, title: '第1节 开营试看', trial: true, allowed: true, reason: 'trial' },
          { index: 1, title: '第2节 正式付费课', trial: false, allowed: false, reason: 'not_logged_in' }
        ],
        seriesLessons: []
      })
    })

    render(<CourseSection post={{ id: 'post-b', title: '实战合集课', course_id: 'camp-b' }} />)

    // 第 1 节为免费试看，自动展示受保护播放器
    await waitFor(() => {
      expect(screen.getByTestId('mock-protected-video')).toHaveTextContent('播放器:post-b:节次0:用户trial')
    })
    expect(screen.getByText('📺 课程视频选集')).toBeInTheDocument()

    // 点击第 2 节付费视频，播放区切换为课程锁卡片
    fireEvent.click(screen.getByText('第2节 正式付费课'))
    expect(screen.queryByTestId('mock-protected-video')).not.toBeInTheDocument()
    expect(screen.getByText('本节为付费系列课程')).toBeInTheDocument()

    // 切回第 1 节试看，播放器立刻恢复
    fireEvent.click(screen.getByText('第1节 开营试看'))
    expect(screen.getByTestId('mock-protected-video')).toHaveTextContent('节次0')
  })

  it('方案 A 同系列多篇目录：展示系列课程目录与上一节/下一节按钮', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        course: {
          courseId: 'series-a',
          includedLevel: null,
          coursePrice: '¥199',
          trial: true,
          hasVideo: true,
          playlistMode: 'single',
          videoCount: 1
        },
        isLoggedIn: false,
        member: null,
        allowed: true,
        reason: 'trial',
        playlist: [{ index: 0, title: '第1节：导学', trial: true, allowed: true, reason: 'trial' }],
        seriesLessons: [
          { index: 0, postId: 'p1', title: '第1节：导学', url: '/article/s-1', trial: true, isCurrent: true, allowed: true },
          { index: 1, postId: 'p2', title: '第2节：进阶', url: '/article/s-2', trial: false, isCurrent: false, allowed: false }
        ]
      })
    })

    render(<CourseSection post={{ id: 'p1', title: '第1节：导学', course_id: 'series-a' }} />)

    await waitFor(() => {
      expect(screen.getByText('📚 系列课程目录')).toBeInTheDocument()
    })
    expect(screen.getByText('第2节：进阶')).toBeInTheDocument()
    expect(screen.getByText('下一节 →')).not.toBeDisabled()
    expect(screen.getByText('← 上一节')).toBeDisabled()
  })
})
