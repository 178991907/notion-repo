import React, { useCallback, useEffect, useState } from 'react'
import ProtectedVideo from '@/components/ProtectedVideo'
import { useMember } from '@/hooks/useMember'
import { CourseLock } from './CourseLock'

/**
 * 课程区：向服务端查询授权状态，决定显示受保护播放器还是课程锁。
 * 前端不做权限判定，只展示服务端结论。
 */
export const CourseSection = ({ post }) => {
  const { isLoggedIn, member, loading: memberLoading } = useMember()
  const [status, setStatus] = useState(null)
  const [checking, setChecking] = useState(true)

  const fetchStatus = useCallback(async () => {
    if (!post?.id) return
    setChecking(true)
    try {
      const res = await fetch(`/api/course/status?postId=${encodeURIComponent(post.id)}`)
      const data = await res.json().catch(() => ({}))
      setStatus(res.ok && data.success ? data : null)
    } catch (err) {
      setStatus(null)
    } finally {
      setChecking(false)
    }
  }, [post?.id])

  useEffect(() => {
    if (!memberLoading) fetchStatus()
  }, [fetchStatus, memberLoading, isLoggedIn, member?.username])

  if (checking && !status) {
    return (
      <div className='w-full py-10 my-6 text-center text-sm text-gray-400 bg-gray-50 dark:bg-gray-800/40 rounded-2xl'>
        正在确认课程授权…
      </div>
    )
  }

  if (status?.allowed) {
    return <ProtectedVideo postId={post.id} username={status.member?.username || member?.username || 'trial'} />
  }

  return <CourseLock post={post} status={status} onRedeemed={fetchStatus} />
}

export default CourseSection
