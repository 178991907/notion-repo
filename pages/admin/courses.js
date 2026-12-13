import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import Head from 'next/head'
import Link from 'next/link'

/**
 * 后台课程授权管理：生成兑换码、手动授权、查看与撤销
 * 接口由 middleware admin 鉴权保护。
 */
export default function AdminCourses() {
  const router = useRouter()
  const [codes, setCodes] = useState([])
  const [grants, setGrants] = useState([])
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [codeForm, setCodeForm] = useState({ courseId: '', count: 1, days: 0, remark: '' })
  const [grantForm, setGrantForm] = useState({ username: '', courseId: '', days: 0, remark: '' })

  const load = useCallback(async () => {
    const [codesRes, grantsRes] = await Promise.all([
      fetch('/api/admin/course-codes'),
      fetch('/api/admin/course-grants')
    ])
    if (codesRes.status === 401 || grantsRes.status === 401) {
      router.push('/admin/login')
      return
    }
    const codesData = await codesRes.json().catch(() => ({}))
    const grantsData = await grantsRes.json().catch(() => ({}))
    if (codesData.success) setCodes(codesData.codes || [])
    if (grantsData.success) setGrants(grantsData.grants || [])
    if (!codesData.success && codesData.error) setError(codesData.error)
  }, [router])

  useEffect(() => {
    load()
  }, [load])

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
          <Link href='/admin' className='text-sm text-gray-500 hover:text-gray-900'>
            ← 返回仪表盘
          </Link>
        </div>
      </nav>

      <main className='max-w-7xl mx-auto px-4 py-8 space-y-8'>
        {message && <div className='p-3 text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg break-all'>{message}</div>}
        {error && <div className='p-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg'>{error}</div>}

        <section className='bg-white rounded-xl shadow-sm border border-gray-200 p-6'>
          <h2 className='text-lg font-bold mb-1'>生成课程兑换码</h2>
          <p className='text-xs text-gray-500 mb-4'>线下收款后生成一次性兑换码发给学员；有效天数填 0 表示长期有效。</p>
          <form
            className='grid grid-cols-1 md:grid-cols-5 gap-3'
            onSubmit={e => {
              e.preventDefault()
              submit('/api/admin/course-codes', codeForm, data =>
                `已生成兑换码：${(data.codes || []).map(c => c.code).join('、')}`
              )
            }}>
            <input className={inputClass} placeholder='课程 ID（course_id）' value={codeForm.courseId}
              onChange={e => setCodeForm({ ...codeForm, courseId: e.target.value })} required />
            <input className={inputClass} type='number' min='1' max='100' placeholder='数量' value={codeForm.count}
              onChange={e => setCodeForm({ ...codeForm, count: e.target.value })} />
            <input className={inputClass} type='number' min='0' placeholder='有效天数（0=长期）' value={codeForm.days}
              onChange={e => setCodeForm({ ...codeForm, days: e.target.value })} />
            <input className={inputClass} placeholder='备注（可选）' value={codeForm.remark}
              onChange={e => setCodeForm({ ...codeForm, remark: e.target.value })} />
            <button className='px-4 py-2 rounded-lg bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 cursor-pointer'>
              生成兑换码
            </button>
          </form>
        </section>

        <section className='bg-white rounded-xl shadow-sm border border-gray-200 p-6'>
          <h2 className='text-lg font-bold mb-1'>手动授权</h2>
          <p className='text-xs text-gray-500 mb-4'>直接给学员账号开通课程（赠送、补录、售后）；有效天数填 0 表示长期有效。</p>
          <form
            className='grid grid-cols-1 md:grid-cols-5 gap-3'
            onSubmit={e => {
              e.preventDefault()
              submit('/api/admin/course-grants', grantForm, () => '授权已开通')
            }}>
            <input className={inputClass} placeholder='学员账号' value={grantForm.username}
              onChange={e => setGrantForm({ ...grantForm, username: e.target.value })} required />
            <input className={inputClass} placeholder='课程 ID（course_id）' value={grantForm.courseId}
              onChange={e => setGrantForm({ ...grantForm, courseId: e.target.value })} required />
            <input className={inputClass} type='number' min='0' placeholder='有效天数（0=长期）' value={grantForm.days}
              onChange={e => setGrantForm({ ...grantForm, days: e.target.value })} />
            <input className={inputClass} placeholder='备注（可选）' value={grantForm.remark}
              onChange={e => setGrantForm({ ...grantForm, remark: e.target.value })} />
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
                <th className='py-2 pr-3'>兑换码</th><th className='py-2 pr-3'>课程</th>
                <th className='py-2 pr-3'>天数</th><th className='py-2 pr-3'>状态</th>
                <th className='py-2 pr-3'>核销账号</th><th className='py-2'>操作</th>
              </tr>
            </thead>
            <tbody>
              {codes.map(c => (
                <tr key={c.id} className='border-b border-gray-100'>
                  <td className='py-2 pr-3 font-mono'>{c.code}</td>
                  <td className='py-2 pr-3'>{c.courseId}</td>
                  <td className='py-2 pr-3'>{Number(c.days) > 0 ? c.days : '长期'}</td>
                  <td className='py-2 pr-3'>{c.status}</td>
                  <td className='py-2 pr-3'>{c.usedBy || '-'}</td>
                  <td className='py-2'>
                    {c.status === 'Unused' && (
                      <button className='text-red-600 hover:underline cursor-pointer'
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
                <th className='py-2 pr-3'>学员账号</th><th className='py-2 pr-3'>课程</th>
                <th className='py-2 pr-3'>来源</th><th className='py-2 pr-3'>到期</th>
                <th className='py-2 pr-3'>状态</th><th className='py-2'>操作</th>
              </tr>
            </thead>
            <tbody>
              {grants.map(g => (
                <tr key={g.id} className='border-b border-gray-100'>
                  <td className='py-2 pr-3'>{g.username}</td>
                  <td className='py-2 pr-3'>{g.courseId}</td>
                  <td className='py-2 pr-3'>{g.source || '-'}</td>
                  <td className='py-2 pr-3'>{g.expireDate || '长期'}</td>
                  <td className='py-2 pr-3'>{g.status}</td>
                  <td className='py-2'>
                    {g.status === 'Active' && (
                      <button className='text-red-600 hover:underline cursor-pointer'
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
