import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * 受保护课程播放器
 * - 播放地址为本站短时令牌代理，源地址不暴露；
 * - 无下载按钮，禁用画中画/远程播放/右键/拖拽；
 * - 移动学员水印（账号名）便于录屏追溯；
 * - 令牌到期前自动续期并保持播放进度。
 */
export const ProtectedVideo = ({ postId, username }) => {
  const videoRef = useRef(null)
  const renewalTimerRef = useRef(null)
  const [streamUrl, setStreamUrl] = useState('')
  const [error, setError] = useState('')
  const [watermarkPos, setWatermarkPos] = useState({ top: '12%', left: '8%' })

  const authorize = useCallback(async () => {
    const res = await fetch('/api/video/authorize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ postId })
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.success) {
      throw new Error(data.error || '播放授权失败')
    }
    return data
  }, [postId])

  const scheduleRenewal = useCallback(
    expiresIn => {
      if (renewalTimerRef.current) clearTimeout(renewalTimerRef.current)
      const delay = Math.max((Number(expiresIn) || 600) - 60, 30) * 1000
      renewalTimerRef.current = setTimeout(async () => {
        try {
          const video = videoRef.current
          const currentTime = video?.currentTime || 0
          const wasPlaying = video && !video.paused
          const data = await authorize()
          setStreamUrl(data.streamUrl)
          scheduleRenewal(data.expiresIn)
          // 换源后恢复进度
          requestAnimationFrame(() => {
            const el = videoRef.current
            if (!el) return
            const restore = () => {
              el.currentTime = currentTime
              if (wasPlaying) el.play().catch(() => {})
              el.removeEventListener('loadedmetadata', restore)
            }
            el.addEventListener('loadedmetadata', restore)
          })
        } catch (err) {
          setError('播放授权已失效，请刷新页面重新登录观看')
        }
      }, delay)
    },
    [authorize]
  )

  useEffect(() => {
    let cancelled = false
    authorize()
      .then(data => {
        if (cancelled) return
        setStreamUrl(data.streamUrl)
        scheduleRenewal(data.expiresIn)
      })
      .catch(err => {
        if (!cancelled) setError(err.message || '播放授权失败')
      })
    return () => {
      cancelled = true
      if (renewalTimerRef.current) clearTimeout(renewalTimerRef.current)
    }
  }, [authorize, scheduleRenewal])

  // 水印随机移动
  useEffect(() => {
    const timer = setInterval(() => {
      setWatermarkPos({
        top: `${8 + Math.random() * 70}%`,
        left: `${5 + Math.random() * 70}%`
      })
    }, 8000)
    return () => clearInterval(timer)
  }, [])

  if (error) {
    return (
      <div className='w-full py-10 px-6 my-6 text-center bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-2xl'>
        <p className='text-sm text-red-600 dark:text-red-400'>{error}</p>
      </div>
    )
  }

  return (
    <div
      className='relative w-full my-6 rounded-2xl overflow-hidden bg-black shadow-lg select-none'
      onContextMenu={e => e.preventDefault()}>
      <video
        ref={videoRef}
        src={streamUrl || undefined}
        controls
        controlsList='nodownload noremoteplayback'
        disablePictureInPicture
        disableRemotePlayback
        playsInline
        preload='metadata'
        draggable={false}
        onContextMenu={e => e.preventDefault()}
        className='w-full aspect-video bg-black'
      />
      {username && (
        <div
          className='pointer-events-none absolute text-white/50 text-xs md:text-sm font-medium transition-all duration-1000'
          style={{ top: watermarkPos.top, left: watermarkPos.left, textShadow: '0 1px 4px rgba(0,0,0,.6)' }}>
          {username}
        </div>
      )}
      {!streamUrl && (
        <div className='absolute inset-0 flex items-center justify-center text-white/80 text-sm'>
          正在加载课程视频…
        </div>
      )}
    </div>
  )
}

export default ProtectedVideo
