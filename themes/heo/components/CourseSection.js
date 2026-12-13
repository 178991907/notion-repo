import React, { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import ProtectedVideo from '@/components/ProtectedVideo'
import { useMember } from '@/hooks/useMember'
import { CourseLock } from './CourseLock'

/**
 * 格式化两位数节次序号（01, 02, ...）
 * @param {number} idx
 * @returns {string}
 */
function formatLessonNo(idx) {
  return String(idx + 1).padStart(2, '0')
}

/**
 * 课程区（网课剧场模式，同时兼容方案 A 一课多篇目录 + 方案 B 单页私有子页多视频选集）
 * 前端不做权限判定，完全以服务端 /api/course/status 结论为准。
 */
export const CourseSection = ({ post }) => {
  const router = useRouter()
  const { isLoggedIn, member, loading: memberLoading } = useMember()
  const [status, setStatus] = useState(null)
  const [checking, setChecking] = useState(true)
  const [activeLessonIndex, setActiveLessonIndex] = useState(0)
  const [userSwitched, setUserSwitched] = useState(false)
  const [autoNext, setAutoNext] = useState(true)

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

  // 切换文章页时重置当前选集序号与切换标记
  useEffect(() => {
    setActiveLessonIndex(0)
    setUserSwitched(false)
  }, [post?.id])

  useEffect(() => {
    if (!memberLoading) fetchStatus()
  }, [fetchStatus, memberLoading, isLoggedIn, member?.username])

  const playlist = useMemo(() => status?.playlist || [], [status])
  const seriesLessons = useMemo(() => status?.seriesLessons || [], [status])

  // 方案 B 初次加载优化：若第 0 节未解锁但页内有可免费试看的节次，默认定位到首个可播放节次
  useEffect(() => {
    if (!userSwitched && playlist.length > 1) {
      const current = playlist[activeLessonIndex]
      if (!current || !current.allowed) {
        const firstPlayable = playlist.findIndex(item => item.allowed)
        if (firstPlayable >= 0 && firstPlayable !== activeLessonIndex) {
          setActiveLessonIndex(firstPlayable)
        }
      }
    }
  }, [playlist, activeLessonIndex, userSwitched])

  const hasPagePlaylist = playlist.length > 1
  const hasSeriesList = seriesLessons.length > 1
  const showTheaterCatalog = hasPagePlaylist || hasSeriesList

  const safeActiveIndex =
    playlist.length > 0
      ? Math.min(Math.max(activeLessonIndex, 0), playlist.length - 1)
      : 0
  const activeLesson = playlist[safeActiveIndex] || null

  // 当前播放区权限结论（方案 B 以当前选中节次为准，单视频回退到整篇结论）
  const activeAllowed = activeLesson ? Boolean(activeLesson.allowed) : Boolean(status?.allowed)
  const activeStatusForLock = useMemo(() => {
    if (!status) return null
    if (!activeLesson) return status
    return {
      ...status,
      allowed: activeLesson.allowed,
      reason: activeLesson.reason
    }
  }, [status, activeLesson])

  // 计算同系列文章中的当前索引（用于方案 A 上一节/下一节快捷跳转）
  const currentSeriesIdx = useMemo(
    () => seriesLessons.findIndex(item => item.isCurrent),
    [seriesLessons]
  )

  const handleSelectPageLesson = idx => {
    setUserSwitched(true)
    setActiveLessonIndex(idx)
  }

  // 上一节 / 下一节统一调度：优先在方案 B 页内切节，到达边界时无缝衔接方案 A 系列文章
  const hasPrev = safeActiveIndex > 0 || currentSeriesIdx > 0
  const hasNext =
    safeActiveIndex < playlist.length - 1 ||
    (currentSeriesIdx >= 0 && currentSeriesIdx < seriesLessons.length - 1)

  const handlePrev = () => {
    if (safeActiveIndex > 0) {
      handleSelectPageLesson(safeActiveIndex - 1)
      return
    }
    if (currentSeriesIdx > 0) {
      router.push(seriesLessons[currentSeriesIdx - 1].url)
    }
  }

  const handleNext = () => {
    if (safeActiveIndex < playlist.length - 1) {
      handleSelectPageLesson(safeActiveIndex + 1)
      return
    }
    if (currentSeriesIdx >= 0 && currentSeriesIdx < seriesLessons.length - 1) {
      router.push(seriesLessons[currentSeriesIdx + 1].url)
    }
  }

  // 播完自动连播下一节（优先切页内下一可播节，其次跳同系列下一篇可播课时）
  const handleVideoEnded = () => {
    if (!autoNext) return
    if (safeActiveIndex < playlist.length - 1) {
      const nextItem = playlist[safeActiveIndex + 1]
      if (nextItem?.allowed) {
        handleSelectPageLesson(safeActiveIndex + 1)
      }
      return
    }
    if (currentSeriesIdx >= 0 && currentSeriesIdx < seriesLessons.length - 1) {
      const nextPost = seriesLessons[currentSeriesIdx + 1]
      if (nextPost?.allowed) {
        router.push(nextPost.url)
      }
    }
  }

  if (checking && !status) {
    return (
      <div className='w-full py-10 my-6 text-center text-sm text-gray-400 bg-gray-50 dark:bg-gray-800/40 rounded-2xl'>
        正在确认课程授权与选集目录…
      </div>
    )
  }

  const displayUsername = status?.member?.username || member?.username || 'trial'
  const courseInfo = status?.course || {}
  const includedTag = courseInfo.includedLevel
    ? `${courseInfo.includedLevel} 免费`
    : courseInfo.coursePrice
      ? `单独售卖 ${courseInfo.coursePrice}`
      : '系列课程'

  // 单节单视频简洁模式（无选集目录时保持清爽布局）
  if (!showTheaterCatalog) {
    return (
      <div className='w-full my-6'>
        {activeAllowed ? (
          <>
            <ProtectedVideo
              postId={post.id}
              lessonIndex={safeActiveIndex}
              username={displayUsername}
            />
            <div className='flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 -mt-3 mb-2 px-1'>
              <span className='inline-flex items-center gap-1.5'>
                <span className='w-2 h-2 rounded-full bg-emerald-500' />
                <span>{includedTag}</span>
              </span>
              <Link
                href='/courses'
                className='text-amber-600 dark:text-amber-400 hover:underline font-medium'>
                🎓 查看全部课程 →
              </Link>
            </div>
          </>
        ) : (
          <CourseLock post={post} status={activeStatusForLock} onRedeemed={fetchStatus} />
        )}
      </div>
    )
  }

  // 网课剧场双栏选集模式（方案 A / 方案 B / A+B 混合）
  const totalCountLabel = hasPagePlaylist
    ? `${playlist.length} 节视频`
    : `${seriesLessons.length} 节课时`

  return (
    <div className='w-full my-6 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 text-white shadow-xl'>
      {/* 顶部剧场信息与控制条 */}
      <div className='px-4 md:px-5 py-3 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3'>
        <div className='flex items-center gap-2.5 min-w-0'>
          <span className='inline-flex items-center px-2 py-0.5 text-[11px] font-bold rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0'>
            🎓 网课选集
          </span>
          <span className='text-sm font-semibold text-white truncate'>
            {activeLesson?.title || post.title}
          </span>
          <span className='text-xs text-slate-400 shrink-0 hidden sm:inline'>
            · {totalCountLabel}
          </span>
          <span className='text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 shrink-0 hidden md:inline'>
            {includedTag}
          </span>
        </div>

        <div className='flex items-center gap-3 shrink-0'>
          <label className='inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none'>
            <input
              type='checkbox'
              checked={autoNext}
              onChange={e => setAutoNext(e.target.checked)}
              className='rounded accent-amber-500 cursor-pointer'
            />
            <span>自动连播</span>
          </label>
          <Link
            href='/courses'
            className='text-xs px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 transition-colors'>
            全部课程
          </Link>
        </div>
      </div>

      {/* 主体：左侧大屏播放区 + 右侧课程选集目录 */}
      <div className='grid grid-cols-1 lg:grid-cols-12'>
        {/* 左侧播放与切课操作区 */}
        <div className='lg:col-span-8 p-3 md:p-4 flex flex-col justify-between bg-black/40'>
          <div>
            {activeAllowed ? (
              <ProtectedVideo
                key={`${post.id}-${safeActiveIndex}`}
                postId={post.id}
                lessonIndex={safeActiveIndex}
                username={displayUsername}
                autoPlay={userSwitched}
                onEnded={handleVideoEnded}
                embedded
              />
            ) : (
              <div className='rounded-xl overflow-hidden bg-white dark:bg-[#1e1e20] text-gray-900 dark:text-white'>
                <CourseLock
                  post={post}
                  status={activeStatusForLock}
                  onRedeemed={fetchStatus}
                />
              </div>
            )}
          </div>

          {/* 底部节次切换控制栏 */}
          <div className='mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between gap-2 text-xs'>
            <button
              type='button'
              disabled={!hasPrev}
              onClick={handlePrev}
              className='px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer'>
              ← 上一节
            </button>

            <span className='text-slate-400 truncate text-center px-2'>
              {hasPagePlaylist
                ? `当前播放：第 ${safeActiveIndex + 1} / ${playlist.length} 节`
                : currentSeriesIdx >= 0
                  ? `当前课时：第 ${currentSeriesIdx + 1} / ${seriesLessons.length} 课`
                  : ''}
            </span>

            <button
              type='button'
              disabled={!hasNext}
              onClick={handleNext}
              className='px-3 py-1.5 rounded-lg bg-amber-500/90 hover:bg-amber-500 text-slate-950 font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer'>
              下一节 →
            </button>
          </div>
        </div>

        {/* 右侧选集目录（兼容方案 B 页内视频列表 + 方案 A 同系列文章列表） */}
        <aside className='lg:col-span-4 border-t lg:border-t-0 lg:border-l border-slate-800 bg-slate-900/70 flex flex-col max-h-[520px]'>
          <div className='overflow-y-auto divide-y divide-slate-800/80 flex-1'>
            {/* 方案 B：本页多视频选集 */}
            {hasPagePlaylist && (
              <div className='p-3'>
                <div className='flex items-center justify-between px-1 pb-2 text-xs font-semibold text-slate-300'>
                  <span>📺 课程视频选集</span>
                  <span className='text-slate-500'>{playlist.length} 节</span>
                </div>
                <ul className='space-y-1.5'>
                  {playlist.map(item => {
                    const isCurrent = item.index === safeActiveIndex
                    return (
                      <li key={item.index}>
                        <button
                          type='button'
                          onClick={() => handleSelectPageLesson(item.index)}
                          className={`w-full text-left px-3 py-2.5 rounded-xl transition-all flex items-start gap-2.5 cursor-pointer ${
                            isCurrent
                              ? 'bg-amber-500/20 border border-amber-400/50 text-white'
                              : 'bg-slate-800/40 hover:bg-slate-800/90 border border-transparent text-slate-300'
                          }`}>
                          <span
                            className={`text-xs font-mono font-bold mt-0.5 shrink-0 ${
                              isCurrent ? 'text-amber-300' : 'text-slate-500'
                            }`}>
                            {formatLessonNo(item.index)}
                          </span>
                          <div className='min-w-0 flex-1'>
                            <div className='text-xs md:text-sm font-medium leading-snug line-clamp-2'>
                              {item.title}
                            </div>
                            <div className='mt-1 flex items-center gap-1.5 flex-wrap'>
                              {isCurrent && (
                                <span className='text-[10px] px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-bold'>
                                  ▶ 正在观看
                                </span>
                              )}
                              {item.trial ? (
                                <span className='text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'>
                                  免费试看
                                </span>
                              ) : item.allowed ? (
                                <span className='text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300'>
                                  已解锁
                                </span>
                              ) : (
                                <span className='text-[10px] px-1.5 py-0.5 rounded bg-slate-700/80 text-slate-400'>
                                  🔒 付费解锁
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}

            {/* 方案 A：同系列多篇课程目录 */}
            {hasSeriesList && (
              <div className='p-3'>
                <div className='flex items-center justify-between px-1 pb-2 text-xs font-semibold text-slate-300'>
                  <span>📚 系列课程目录</span>
                  <span className='text-slate-500'>{seriesLessons.length} 课</span>
                </div>
                <ul className='space-y-1.5'>
                  {seriesLessons.map((lesson, idx) => (
                    <li key={lesson.postId}>
                      <Link
                        href={lesson.url}
                        className={`block w-full px-3 py-2.5 rounded-xl transition-all ${
                          lesson.isCurrent
                            ? 'bg-indigo-500/25 border border-indigo-400/50 text-white'
                            : 'bg-slate-800/40 hover:bg-slate-800/90 border border-transparent text-slate-300'
                        }`}>
                        <div className='flex items-start gap-2.5'>
                          <span
                            className={`text-xs font-mono font-bold mt-0.5 shrink-0 ${
                              lesson.isCurrent ? 'text-indigo-300' : 'text-slate-500'
                            }`}>
                            {formatLessonNo(idx)}
                          </span>
                          <div className='min-w-0 flex-1'>
                            <div className='text-xs md:text-sm font-medium leading-snug line-clamp-2'>
                              {lesson.title}
                            </div>
                            <div className='mt-1 flex items-center gap-1.5 flex-wrap'>
                              {lesson.isCurrent && (
                                <span className='text-[10px] px-1.5 py-0.5 rounded bg-indigo-400 text-slate-950 font-bold'>
                                  当前学习
                                </span>
                              )}
                              {lesson.trial ? (
                                <span className='text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'>
                                  免费试看
                                </span>
                              ) : lesson.allowed ? (
                                <span className='text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300'>
                                  已解锁
                                </span>
                              ) : (
                                <span className='text-[10px] px-1.5 py-0.5 rounded bg-slate-700/80 text-slate-400'>
                                  🔒 付费解锁
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}

export default CourseSection
