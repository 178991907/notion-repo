import { useMemo, useState } from 'react'
import Link from 'next/link'
import { fetchGlobalAllData } from '@/lib/db/SiteDataApi'
import { aggregateCourseCatalog } from '@/lib/course/coursePlaylist'
import { useMember } from '@/hooks/useMember'
import { siteConfig } from '@/lib/config'

/**
 * 全站课程中心广场首页
 * 路由：/courses
 * 按 course_id 自动聚合成系列网课卡片墙，兼容方案 A（一课多篇）与方案 B（单页多视频）。
 */
const CoursesIndex = props => {
  const { courses = [] } = props
  const { member, isLoggedIn, loading: memberLoading, openAuthModal, logout } = useMember()
  const [filter, setFilter] = useState('all')
  const [keyword, setKeyword] = useState('')

  const siteTitle = siteConfig('TITLE', '课程中心', props.NOTION_CONFIG)

  const filteredCourses = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    return (courses || []).filter(c => {
      if (filter === 'standalone' && c.includedLevel) return false
      if (filter === 'member' && !c.includedLevel) return false
      if (filter === 'trial' && !c.hasTrial) return false
      if (q) {
        const hay = [c.title, c.courseId, c.summary, ...(c.lessons || []).map(l => l.title)]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [courses, filter, keyword])

  return (
    <div className='w-full min-h-screen px-4 md:px-6 py-6 max-w-7xl mx-auto'>
      {/* 顶部课程中心横幅 */}
      <div className='w-full mb-8 relative overflow-hidden rounded-3xl bg-gradient-to-r from-slate-950 via-slate-900 to-amber-950 text-white p-6 md:p-10 shadow-xl border border-amber-500/20'>
        <div className='absolute -right-16 -top-16 w-72 h-72 bg-amber-500/20 rounded-full blur-3xl pointer-events-none' />
        <div className='absolute -left-16 -bottom-16 w-64 h-64 bg-indigo-500/20 rounded-full blur-3xl pointer-events-none' />

        <div className='relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6'>
          <div className='max-w-2xl'>
            <div className='inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/20 border border-amber-400/40 text-amber-300 text-xs font-semibold mb-3'>
              <span>🎓</span>
              <span>{siteTitle} · 系统化实战网课</span>
            </div>
            <h1 className='text-2xl md:text-4xl font-extrabold tracking-tight mb-2 flex items-center gap-2'>
              <span>🎓</span>
              <span>课程中心</span>
            </h1>
            <p className='text-slate-300 text-sm md:text-base leading-relaxed'>
              支持系列选集连续播放、免费试看与独立兑换码授权。点击任意课程即可进入网课剧场模式学习。
            </p>
          </div>

          {/* 学员/会员登录态卡片 */}
          <div className='w-full md:w-auto shrink-0'>
            {!memberLoading && isLoggedIn && member ? (
              <div className='bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl p-4 md:p-5 flex flex-col gap-2.5 min-w-[240px] shadow-lg'>
                <div className='flex items-center gap-2.5'>
                  <div className='w-9 h-9 rounded-full bg-amber-400 text-slate-950 font-bold flex items-center justify-center text-sm'>
                    {member.username.slice(0, 1).toUpperCase()}
                  </div>
                  <div>
                    <div className='font-bold text-sm text-white flex items-center gap-1.5'>
                      <span>{member.username}</span>
                      <span className='text-[10px] px-1.5 py-0.5 rounded bg-amber-400/25 text-amber-300 font-semibold'>
                        {member.level || 'Normal'}
                      </span>
                    </div>
                    <div className='text-xs text-slate-300'>已登录学习账号</div>
                  </div>
                </div>
                <div className='pt-2 border-t border-white/10 flex items-center justify-between text-xs'>
                  <span className='text-emerald-400'>● 在线学习中</span>
                  <button
                    type='button'
                    onClick={() => void logout()}
                    className='text-slate-300 hover:text-white cursor-pointer'>
                    退出登录
                  </button>
                </div>
              </div>
            ) : (
              <div className='flex flex-col sm:flex-row md:flex-col gap-2.5 w-full sm:w-auto'>
                <button
                  type='button'
                  onClick={() => openAuthModal('login')}
                  className='px-6 py-3 rounded-xl text-sm font-semibold bg-amber-400 text-slate-950 hover:bg-amber-300 transition-all shadow-md cursor-pointer'>
                  学员 / 会员登录
                </button>
                <button
                  type='button'
                  onClick={() => openAuthModal('student-register')}
                  className='px-6 py-3 rounded-xl text-sm font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/20 transition-all cursor-pointer'>
                  免费注册学员账号
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 筛选 Tab 与关键词搜索栏 */}
      <div className='flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mb-6 pb-4 border-b border-gray-200 dark:border-gray-800'>
        <div className='flex items-center gap-2 flex-wrap'>
          {[
            { id: 'all', label: `全部课程 (${courses.length})` },
            { id: 'standalone', label: '单独售卖' },
            { id: 'member', label: 'VIP / SVIP 免费' },
            { id: 'trial', label: '含免费试看' }
          ].map(tab => (
            <button
              key={tab.id}
              type='button'
              onClick={() => setFilter(tab.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                filter === tab.id
                  ? 'bg-amber-500 text-white shadow-sm'
                  : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
              }`}>
              {tab.label}
            </button>
          ))}
        </div>

        <input
          type='search'
          value={keyword}
          onChange={e => setKeyword(e.target.value)}
          placeholder='搜索课程名称或编号…'
          className='w-full sm:w-64 px-3.5 py-2 text-sm rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#1e1e20] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500'
        />
      </div>

      {/* 课程卡片网格 */}
      {filteredCourses.length > 0 ? (
        <div className='grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6'>
          {filteredCourses.map(course => (
            <div
              key={course.courseId}
              className='group flex flex-col rounded-2xl overflow-hidden bg-white dark:bg-[#1e1e20] border border-gray-200 dark:border-gray-800 shadow-sm hover:shadow-xl hover:-translate-y-0.5 transition-all'>
              {/* 课程封面区 */}
              <Link href={course.firstLessonUrl} className='block relative aspect-video overflow-hidden bg-slate-900'>
                {course.coverUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={course.coverUrl}
                    alt={course.title}
                    className='w-full h-full object-cover group-hover:scale-105 transition-transform duration-500'
                  />
                ) : (
                  <div className='w-full h-full bg-gradient-to-br from-slate-900 via-indigo-950 to-amber-900 p-6 flex flex-col justify-end'>
                    <span className='text-3xl mb-2'>🎓</span>
                    <div className='text-white font-bold text-lg line-clamp-2 leading-snug'>
                      {course.title}
                    </div>
                  </div>
                )}

                {/* 左上角权益徽标 */}
                <div className='absolute top-3 left-3 flex items-center gap-1.5'>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold backdrop-blur-md shadow-sm ${
                      course.includedLevel
                        ? 'bg-indigo-600/90 text-white'
                        : 'bg-amber-400/95 text-slate-950'
                    }`}>
                    {course.includedLevel ? `${course.includedLevel} 免费` : '单独售卖'}
                  </span>
                  {course.hasTrial && (
                    <span className='px-2 py-1 rounded-full text-[11px] font-bold bg-emerald-500/90 text-white backdrop-blur-md'>
                      可试看
                    </span>
                  )}
                </div>

                {/* 右下角课时数 */}
                <div className='absolute bottom-3 right-3 px-2.5 py-0.5 rounded-md bg-black/70 text-white text-xs font-medium backdrop-blur-sm'>
                  {course.lessonCount > 1 ? `共 ${course.lessonCount} 课` : '系列课程'}
                </div>
              </Link>

              {/* 课程信息与选集预览 */}
              <div className='p-5 flex-1 flex flex-col justify-between'>
                <div>
                  <Link
                    href={course.firstLessonUrl}
                    className='text-base font-bold text-gray-900 dark:text-white group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors line-clamp-2'>
                    {course.title}
                  </Link>
                  {course.summary && (
                    <p className='mt-2 text-xs text-gray-500 dark:text-gray-400 line-clamp-2 leading-relaxed'>
                      {course.summary}
                    </p>
                  )}

                  {/* 多课目录预览（方案 A 多篇课程直接展示前几节快捷入口） */}
                  {course.lessons && course.lessons.length > 1 && (
                    <ul className='mt-3 pt-3 border-t border-gray-100 dark:border-gray-800 space-y-1.5'>
                      {course.lessons.slice(0, 3).map((lesson, idx) => (
                        <li key={lesson.id}>
                          <Link
                            href={lesson.url}
                            className='flex items-center justify-between gap-2 text-xs text-gray-600 dark:text-gray-300 hover:text-amber-600 dark:hover:text-amber-400'>
                            <span className='truncate'>
                              {String(idx + 1).padStart(2, '0')}. {lesson.title}
                            </span>
                            {lesson.trial && (
                              <span className='text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 shrink-0'>
                                试看
                              </span>
                            )}
                          </Link>
                        </li>
                      ))}
                      {course.lessonCount > 3 && (
                        <li className='text-[11px] text-gray-400'>
                          … 还有 {course.lessonCount - 3} 节课时
                        </li>
                      )}
                    </ul>
                  )}
                </div>

                <div className='mt-4 pt-3 border-t border-gray-100 dark:border-gray-800 flex items-center justify-between'>
                  <div className='text-base font-extrabold text-amber-600 dark:text-amber-400'>
                    {course.coursePrice || (course.includedLevel ? `${course.includedLevel} 专享` : '付费课程')}
                  </div>
                  <Link
                    href={course.firstLessonUrl}
                    className='px-4 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-amber-500 to-orange-500 text-white hover:brightness-105 shadow-sm transition-all'>
                    进入学习 →
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className='w-full py-20 text-center bg-gray-50 dark:bg-[#1e1e20] rounded-2xl border border-dashed border-gray-200 dark:border-gray-800'>
          <div className='text-4xl mb-3'>🎓</div>
          <h3 className='text-base font-semibold text-gray-700 dark:text-gray-300'>
            暂无匹配的课程
          </h3>
          <p className='text-xs text-gray-400 mt-1 max-w-sm mx-auto'>
            在 Notion 文章数据库中为文章填写 course_id 与 video_block_id 并设为 Published，即可自动出现在课程中心。
          </p>
        </div>
      )}
    </div>
  )
}

export async function getStaticProps({ locale }) {
  const props = await fetchGlobalAllData({ from: 'courses-index', locale })
  const allPosts =
    props.allPages?.filter(
      page => page.type === 'Post' && page.status === 'Published'
    ) || []

  props.courses = aggregateCourseCatalog(allPosts)
  delete props.allPages

  return {
    props,
    revalidate: process.env.NEXT_PUBLIC_REVALIDATE_SECOND || 60
  }
}

export default CoursesIndex
