import React, { useState } from 'react'
import { siteConfig } from '@/lib/config'
import CONFIG from '../config'
import { useMember } from '@/hooks/useMember'

/**
 * 课程锁定卡片：课程单独收费，部分课程授权 VIP/SVIP 免费。
 * 未登录 -> 登录/注册普通学员账号；已登录未授权 -> 购买说明 + 兑换码输入。
 */
export const CourseLock = ({ post, status, onRedeemed }) => {
  const { isLoggedIn, member, openAuthModal } = useMember()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const purchaseTips = siteConfig(
    'HEO_COURSE_PURCHASE_TIPS',
    '线下付款后，管理员会发放课程兑换码，输入兑换码即可解锁本系列全部课程。',
    CONFIG
  )
  const contactUrl = siteConfig('HEO_COURSE_CONTACT_URL', '', CONFIG) ||
    siteConfig('HEO_SOCIAL_CARD_URL', '', CONFIG)

  const includedLevel = status?.course?.includedLevel || post?.included_level
  const price = status?.course?.coursePrice || post?.course_price
  const reason = status?.reason

  const handleRedeem = async e => {
    if (e) e.preventDefault()
    const cleanCode = code.trim()
    if (!cleanCode) {
      setError('请输入课程兑换码')
      return
    }
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/course/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cleanCode })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        if (data.alreadyGranted && onRedeemed) onRedeemed()
        throw new Error(data.error || '兑换失败，请核对兑换码')
      }
      if (onRedeemed) onRedeemed()
    } catch (err) {
      setError(err.message || '兑换失败，请稍后再试')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className='w-full py-14 px-6 my-8 flex flex-col items-center justify-center bg-gradient-to-b from-amber-50/70 via-white to-orange-50/30 dark:from-amber-950/20 dark:via-[#1e1e20] dark:to-orange-950/10 border border-amber-100 dark:border-amber-900/40 rounded-3xl shadow-sm text-center'>
      <div className='relative mb-5'>
        <div className='w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-500 text-white flex items-center justify-center text-3xl shadow-lg'>
          <span>🎓</span>
        </div>
        <span className='absolute -top-1 -right-1 px-2.5 py-0.5 text-[10px] font-bold bg-amber-400 text-amber-950 rounded-full shadow-sm'>
          系列课程
        </span>
      </div>

      <h3 className='text-xl md:text-2xl font-bold text-gray-900 dark:text-white mb-2'>
        本节为付费系列课程
      </h3>

      {price && (
        <p className='text-lg font-bold text-amber-600 dark:text-amber-400 mb-2'>{price}</p>
      )}

      <p className='text-sm text-gray-500 dark:text-gray-400 max-w-md mb-3 leading-relaxed'>
        {purchaseTips}
      </p>

      {includedLevel && (
        <p className='text-xs text-indigo-600 dark:text-indigo-400 mb-6'>
          👑 {includedLevel === 'SVIP' ? 'SVIP 高级会员' : 'VIP / SVIP 会员'}可免费观看本课程，登录会员账号即可解锁。
          {reason === 'member_expired' && '你的会员已到期，续期后可继续免费观看，或单独购买本课程。'}
        </p>
      )}

      {!isLoggedIn ? (
        <div className='flex flex-col sm:flex-row items-center gap-3 w-full max-w-sm'>
          <button
            onClick={() => openAuthModal('login')}
            className='w-full py-3 px-5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-amber-500 to-orange-500 shadow-md hover:brightness-105 transition-all cursor-pointer'>
            登录账号观看
          </button>
          <button
            onClick={() => openAuthModal('student-register')}
            className='w-full py-3 px-5 rounded-xl text-sm font-semibold text-amber-700 dark:text-amber-300 bg-white dark:bg-gray-800 border border-amber-200 dark:border-amber-900 hover:bg-amber-50 dark:hover:bg-gray-700 transition-all cursor-pointer'>
            注册学员账号
          </button>
        </div>
      ) : (
        <form onSubmit={handleRedeem} className='w-full max-w-sm space-y-3'>
          <p className='text-xs text-gray-400'>
            当前账号：<span className='font-bold text-gray-600 dark:text-gray-300'>{member?.username}</span>
            {reason === 'grant_expired' && '，你的课程授权已到期，可重新购买兑换。'}
          </p>
          <input
            type='text'
            value={code}
            onChange={e => {
              setCode(e.target.value.toUpperCase())
              setError('')
            }}
            placeholder='输入课程兑换码，如 TK-XXXX-XXXX-XXXX'
            className='w-full px-4 py-3 text-center tracking-widest text-sm font-medium rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/80 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-amber-500 transition-all uppercase'
          />
          {error && <p className='text-xs text-rose-500 dark:text-rose-400 font-medium'>{error}</p>}
          <button
            type='submit'
            disabled={loading}
            className='w-full py-3 px-5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-amber-500 to-orange-500 shadow-md hover:brightness-105 transition-all disabled:opacity-50 cursor-pointer'>
            {loading ? '正在兑换…' : '兑换并解锁课程'}
          </button>
        </form>
      )}

      {contactUrl && (
        <a
          href={contactUrl}
          target='_blank'
          rel='noopener noreferrer'
          className='mt-5 text-xs text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-1'>
          <span>联系管理员购买课程 →</span>
        </a>
      )}
    </div>
  )
}

export default CourseLock
