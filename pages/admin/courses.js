import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import Head from 'next/head'
import Link from 'next/link'
import SearchableSelect from '@/components/admin/SearchableSelect'

/**
 * 根据会员等级返回对应徽标颜色样式
 * @param {string} level
 * @returns {string}
 */
function getLevelBadgeClass(level) {
  if (level === 'SVIP') return 'bg-purple-100 text-purple-700'
  if (level === 'VIP') return 'bg-blue-100 text-blue-700'
  return 'bg-gray-100 text-gray-600'
}

/**
 * 后台课程授权管理：生成兑换码、手动授权、查看与撤销
 * - 支持点击下拉选择已有课程与已有学员账号，并按关键词实时搜索；
 * - 接口由 middleware admin 鉴权与内部 Token 校验双重保护。
 */
export default function AdminCourses() {
  const router = useRouter()
  const [codes, setCodes] = useState([])
  const [grants, setGrants] = useState([])
  const [courseList, setCourseList] = useState([])
  const [memberList, setMemberList] = useState([])
  const [loadingOptions, setLoadingOptions] = useState(true)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [codeForm, setCodeForm] = useState({ courseId: '', count: 1, days: 0, remark: '' })
  const [grantForm, setGrantForm] = useState({ username: '', courseId: '', days: 0, remark: '' })

  const load = useCallback(async () => {
    setLoadingOptions(true)
    try {
      const [codesRes, grantsRes, optionsRes] = await Promise.all([
        fetch('/api/admin/course-codes'),
        fetch('/api/admin/course-grants'),
        fetch('/api/admin/course-options')
      ])
      if (codesRes.status === 401 || grantsRes.status === 401 || optionsRes.status === 401) {
        router.push('/admin/login')
        return
      }
      const [codesData, grantsData, optionsData] = await Promise.all([
        codesRes.json().catch(() => ({})),
        grantsRes.json().catch(() => ({})),
        optionsRes.json().catch(() => ({}))
      ])
      if (codesData.success) setCodes(codesData.codes || [])
      if (grantsData.success) setGrants(grantsData.grants || [])
      if (optionsData.success) {
        setCourseList(optionsData.courses || [])
        setMemberList(optionsData.members || [])
      }
      if (!codesData.success && codesData.error) setError(codesData.error)
    } finally {
      setLoadingOptions(false)
    }
  }, [router])

  useEffect(() => {
    load()
  }, [load])

  // 将课程列表转换为下拉搜索组件选项
  const courseOptions = useMemo(
    () =>
      courseList.map(c => {
        const levelTag = c.includedLevel ? `${c.includedLevel}免费` : '单独售卖'
        const metaParts = []
        if (c.lessonCount > 0) metaParts.push(`${c.lessonCount} 节`)
        if (c.coursePrice) metaParts.push(c.coursePrice)
        if (c.title && c.title !== c.courseId) metaParts.push(c.title)
        return {
          value: c.courseId,
          label: c.courseId,
          sublabel: metaParts.join(' · '),
          badge: levelTag,
          badgeClass: c.includedLevel
            ? 'bg-indigo-100 text-indigo-700'
            : 'bg-amber-100 text-amber-800',
          keywords: [c.courseId, c.title, ...(c.titles || []), c.coursePrice, levelTag].join(' ')
        }
      }),
    [courseList]
  )

  // 建立 courseId -> 课程标题 映射，方便下方表格展示更直观
  const courseTitleMap = useMemo(() => {
    const map = {}
    courseList.forEach(c => {
      if (c.courseId && c.title && c.title !== c.courseId) {
        map[c.courseId] = c.title
      }
    })
    return map
  }, [courseList])

  // 将学员/会员列表转换为下拉搜索组件选项
  const memberOptions = useMemo(
    () =>
      memberList.map(m => {
        const statusParts = [m.status === 'Active' ? '正常' : m.status]
        if (m.expireDate) statusParts.push(`到期 ${m.expireDate}`)
        return {
          value: m.username,
          label: m.username,
          sublabel: statusParts.join(' · '),
          badge: m.level || 'Normal',
          badgeClass: getLevelBadgeClass(m.level),
          keywords: [m.username, m.level, m.status].join(' ')
        }
      }),
    [memberList]
  )

  const submit = async (url, body, successText) => {
    setMessage('')
    setError('')
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) throw new Error(data.error || '操作失败')
      setMessage(successText(data))
      await load()
      return data
    } catch (err) {
      setError(err.message || '操作失败')
      return null
    }
  }

  const revoke = async (url, id, label) => {
    if (!window.confirm(`确认${label}？`)) return
    setMessage('')
    setError('')
    try {
      const res = await fetch(url, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) throw new Error(data.error || '操作失败')
      setMessage(data.message || '操作成功')
      await load()
    } catch (err) {
      setError(err.message || '操作失败')
    }
  }

  const inputClass =
    'w-full px-3 py-2 text-sm rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-amber-500'

  return (
    <div className='min-h-screen bg-gray-50'>
      <Head>
        <title>课程授权管理 | notionrepo</title>
      </Head>
      <nav className='bg-white shadow-sm border-b border-gray-200'>
        <div className='max-w-7xl mx-auto px-4 h-16 flex items-center justify-between'>
          <span className='text-xl font-bold text-gray-900'>🎓 课程授权管理</span>
          <div className='flex items-center gap-4'>
            <button
              type='button'
              onClick={load}
              disabled={loadingOptions}
              className='text-xs px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50 cursor-pointer'>
              {loadingOptions ? '刷新中…' : '↻ 刷新课程与学员'}
            </button>
            <Link href='/admin' className='text-sm text-gray-500 hover:text-gray-900'>
              ← 返回仪表盘
            </Link>
          </div>
        </div>
      </nav>

      <main className='max-w-7xl mx-auto px-4 py-8 space-y-8'>
        {message && (
          <div className='p-3 text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg break-all'>
            {message}
          </div>
        )}
        {error && (
          <div className='p-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg'>
            {error}
          </div>
        )}

        <section className='bg-white rounded-xl shadow-sm border border-gray-200 p-6'>
          <h2 className='text-lg font-bold mb-1'>生成课程兑换码</h2>
          <p className='text-xs text-gray-500 mb-4'>
            线下收款后生成一次性兑换码发给学员；点击课程框可直接选择已有课程或输入关键词搜索；有效天数填 0 表示长期有效。
          </p>
          <form
            className='grid grid-cols-1 md:grid-cols-5 gap-3'
            onSubmit={e => {
              e.preventDefault()
              submit('/api/admin/course-codes', codeForm, data =>
                `已生成兑换码：${(data.codes || []).map(c => c.code).join('、')}`
              )
            }}>
            <SearchableSelect
              ariaLabel='选择或搜索课程 ID'
              placeholder='选择或搜索课程 ID（course_id）'
              value={codeForm.courseId}
              onChange={val => setCodeForm({ ...codeForm, courseId: val })}
              options={courseOptions}
              loading={loadingOptions}
              emptyText='文章库暂无配置 course_id 的课程，可直接手填'
              ringClass='focus:ring-amber-500'
              required
            />
            <input
              className={inputClass}
              type='number'
              min='1'
              max='100'
              placeholder='数量'
              value={codeForm.count}
              onChange={e => setCodeForm({ ...codeForm, count: e.target.value })}
            />
            <input
              className={inputClass}
              type='number'
              min='0'
              placeholder='有效天数（0=长期）'
              value={codeForm.days}
              onChange={e => setCodeForm({ ...codeForm, days: e.target.value })}
            />
            <input
              className={inputClass}
              placeholder='备注（可选）'
              value={codeForm.remark}
              onChange={e => setCodeForm({ ...codeForm, remark: e.target.value })}
            />
            <button className='px-4 py-2 rounded-lg bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 cursor-pointer'>
              生成兑换码
            </button>
          </form>
        </section>

        <section className='bg-white rounded-xl shadow-sm border border-gray-200 p-6'>
          <h2 className='text-lg font-bold mb-1'>手动授权</h2>
          <p className='text-xs text-gray-500 mb-4'>
            直接给学员账号开通课程（赠送、补录、售后）；点击输入框可直接下拉选择已有学员与课程并支持关键词搜索；有效天数填 0 表示长期有效。
          </p>
          <form
            className='grid grid-cols-1 md:grid-cols-5 gap-3'
            onSubmit={e => {
              e.preventDefault()
              submit('/api/admin/course-grants', grantForm, () => '授权已开通')
            }}>
            <SearchableSelect
              ariaLabel='选择或搜索学员账号'
              placeholder='选择或搜索学员账号'
              value={grantForm.username}
              onChange={val => setGrantForm({ ...grantForm, username: val })}
              options={memberOptions}
              loading={loadingOptions}
              emptyText='会员库暂无学员账号'
              ringClass='focus:ring-indigo-500'
              required
            />
            <SearchableSelect
              ariaLabel='选择或搜索授权课程 ID'
              placeholder='选择或搜索课程 ID（course_id）'
              value={grantForm.courseId}
              onChange={val => setGrantForm({ ...grantForm, courseId: val })}
              options={courseOptions}
              loading={loadingOptions}
              emptyText='文章库暂无配置 course_id 的课程，可直接手填'
              ringClass='focus:ring-indigo-500'
              required
            />
            <input
              className={inputClass}
              type='number'
              min='0'
              placeholder='有效天数（0=长期）'
              value={grantForm.days}
              onChange={e => setGrantForm({ ...grantForm, days: e.target.value })}
            />
            <input
              className={inputClass}
              placeholder='备注（可选）'
              value={grantForm.remark}
              onChange={e => setGrantForm({ ...grantForm, remark: e.target.value })}
            />
            <button className='px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 cursor-pointer'>
              开通授权
            </button>
          </form>
        </section>

        <section className='bg-white rounded-xl shadow-sm border border-gray-200 p-6 overflow-x-auto'>
          <h2 className='text-lg font-bold mb-4'>兑换码列表（{codes.length}）</h2>
          <table className='w-full text-sm'>
            <thead>
              <tr className='text-left text-gray-500 border-b'>
                <th className='py-2 pr-3'>兑换码</th>
                <th className='py-2 pr-3'>课程</th>
                <th className='py-2 pr-3'>天数</th>
                <th className='py-2 pr-3'>状态</th>
                <th className='py-2 pr-3'>核销账号</th>
                <th className='py-2'>操作</th>
              </tr>
            </thead>
            <tbody>
              {codes.map(c => (
                <tr key={c.id} className='border-b border-gray-100'>
                  <td className='py-2 pr-3 font-mono'>{c.code}</td>
                  <td className='py-2 pr-3'>
                    <div>{c.courseId}</div>
                    {courseTitleMap[c.courseId] && (
                      <div className='text-xs text-gray-400 truncate max-w-xs'>
                        {courseTitleMap[c.courseId]}
                      </div>
                    )}
                  </td>
                  <td className='py-2 pr-3'>{Number(c.days) > 0 ? c.days : '长期'}</td>
                  <td className='py-2 pr-3'>{c.status}</td>
                  <td className='py-2 pr-3'>{c.usedBy || '-'}</td>
                  <td className='py-2'>
                    {c.status === 'Unused' && (
                      <button
                        className='text-red-600 hover:underline cursor-pointer'
                        onClick={() => revoke('/api/admin/course-codes', c.id, '作废该兑换码')}>
                        作废
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className='bg-white rounded-xl shadow-sm border border-gray-200 p-6 overflow-x-auto'>
          <h2 className='text-lg font-bold mb-4'>授权名单（{grants.length}）</h2>
          <table className='w-full text-sm'>
            <thead>
              <tr className='text-left text-gray-500 border-b'>
                <th className='py-2 pr-3'>学员账号</th>
                <th className='py-2 pr-3'>课程</th>
                <th className='py-2 pr-3'>来源</th>
                <th className='py-2 pr-3'>到期</th>
                <th className='py-2 pr-3'>状态</th>
                <th className='py-2'>操作</th>
              </tr>
            </thead>
            <tbody>
              {grants.map(g => (
                <tr key={g.id} className='border-b border-gray-100'>
                  <td className='py-2 pr-3'>{g.username}</td>
                  <td className='py-2 pr-3'>
                    <div>{g.courseId}</div>
                    {courseTitleMap[g.courseId] && (
                      <div className='text-xs text-gray-400 truncate max-w-xs'>
                        {courseTitleMap[g.courseId]}
                      </div>
                    )}
                  </td>
                  <td className='py-2 pr-3'>{g.source || '-'}</td>
                  <td className='py-2 pr-3'>{g.expireDate || '长期'}</td>
                  <td className='py-2 pr-3'>{g.status}</td>
                  <td className='py-2'>
                    {g.status === 'Active' && (
                      <button
                        className='text-red-600 hover:underline cursor-pointer'
                        onClick={() => revoke('/api/admin/course-grants', g.id, '撤销该授权')}>
                        撤销
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </main>
    </div>
  )
}
