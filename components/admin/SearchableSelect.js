import { useEffect, useId, useMemo, useRef, useState } from 'react'

/**
 * 后台通用可搜索下拉选择框（Combobox）
 * - 点击/聚焦输入框自动展开已有选项列表，无需记忆 ID 或账号名；
 * - 输入关键词按值、标题、副标题实时模糊搜索；
 * - 支持键盘上下键选择、回车确认、ESC 关闭与一键清空；
 * - 兼容直接输入尚未建档的新值（allowCustom=true）。
 */
export default function SearchableSelect({
  value = '',
  onChange,
  options = [],
  placeholder = '点击选择或输入关键词搜索',
  loading = false,
  emptyText = '暂无可选项',
  required = false,
  allowCustom = true,
  ringClass = 'focus:ring-amber-500',
  ariaLabel
}) {
  const containerRef = useRef(null)
  const inputRef = useRef(null)
  const listboxId = useId()
  const [open, setOpen] = useState(false)
  // 记录用户是否正在键入关键词筛选；初次点击已选值时默认展示全部选项便于切换
  const [isFiltering, setIsFiltering] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)

  // 点击组件外部时自动收起下拉浮层
  useEffect(() => {
    const handleOutsideClick = e => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false)
        setIsFiltering(false)
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [])

  // 根据输入关键词实时过滤下拉候选项
  const filteredOptions = useMemo(() => {
    const keyword = String(value || '').trim().toLowerCase()
    if (!keyword || !isFiltering) return options
    return options.filter(opt => {
      const haystack = [
        opt.value,
        opt.label,
        opt.sublabel,
        opt.badge,
        opt.keywords
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return haystack.includes(keyword)
    })
  }, [options, value, isFiltering])

  // 选项列表变化时保持高亮索引不越界
  useEffect(() => {
    if (activeIndex >= filteredOptions.length) {
      setActiveIndex(0)
    }
  }, [filteredOptions.length, activeIndex])

  const handleSelect = opt => {
    onChange(opt.value)
    setOpen(false)
    setIsFiltering(false)
  }

  const handleKeyDown = e => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true)
      return
    }
    if (!open) return

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (filteredOptions.length > 0) {
        setActiveIndex(prev => (prev + 1) % filteredOptions.length)
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (filteredOptions.length > 0) {
        setActiveIndex(prev => (prev - 1 + filteredOptions.length) % filteredOptions.length)
      }
    } else if (e.key === 'Enter') {
      if (filteredOptions.length > 0 && activeIndex >= 0 && activeIndex < filteredOptions.length) {
        // 下拉打开且存在高亮项时，回车优先选中该项而非误触提交
        e.preventDefault()
        handleSelect(filteredOptions[activeIndex])
      }
    } else if (e.key === 'Escape') {
      setOpen(false)
      setIsFiltering(false)
    }
  }

  return (
    <div ref={containerRef} className='relative w-full'>
      <div className='relative'>
        <input
          ref={inputRef}
          type='text'
          autoComplete='off'
          aria-label={ariaLabel || placeholder}
          aria-expanded={open}
          aria-controls={listboxId}
          role='combobox'
          className={`w-full pl-3 pr-14 py-2 text-sm rounded-lg border border-gray-300 bg-white focus:outline-none focus:ring-2 ${ringClass}`}
          placeholder={loading ? '正在加载选项…' : placeholder}
          value={value}
          required={required}
          onFocus={() => {
            setOpen(true)
            // 若当前值已精确匹配某选项，打开时先展示全量便于一键改选
            const exact = options.some(o => o.value === value)
            setIsFiltering(Boolean(value) && !exact)
          }}
          onClick={() => {
            if (!open) {
              setOpen(true)
              const exact = options.some(o => o.value === value)
              setIsFiltering(Boolean(value) && !exact)
            }
          }}
          onChange={e => {
            onChange(e.target.value)
            setOpen(true)
            setIsFiltering(true)
            setActiveIndex(0)
          }}
          onKeyDown={handleKeyDown}
        />

        {/* 右侧操作区：一键清空 + 下拉展开/收起按钮 */}
        <div className='absolute inset-y-0 right-1.5 flex items-center gap-0.5'>
          {value && (
            <button
              type='button'
              tabIndex={-1}
              title='清空输入'
              aria-label='清空输入'
              onClick={e => {
                e.stopPropagation()
                onChange('')
                setIsFiltering(false)
                setOpen(true)
                inputRef.current?.focus()
              }}
              className='p-1 text-gray-400 hover:text-gray-600 rounded cursor-pointer'>
              <svg className='w-3.5 h-3.5' viewBox='0 0 20 20' fill='currentColor'>
                <path
                  fillRule='evenodd'
                  d='M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z'
                  clipRule='evenodd'
                />
              </svg>
            </button>
          )}
          <button
            type='button'
            tabIndex={-1}
            title={open ? '收起列表' : '展开选项列表'}
            aria-label={open ? '收起列表' : '展开选项列表'}
            onClick={e => {
              e.stopPropagation()
              if (open) {
                setOpen(false)
                setIsFiltering(false)
              } else {
                setOpen(true)
                setIsFiltering(false)
                inputRef.current?.focus()
              }
            }}
            className='p-1 text-gray-400 hover:text-gray-600 rounded cursor-pointer'>
            <svg
              className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`}
              viewBox='0 0 20 20'
              fill='currentColor'>
              <path
                fillRule='evenodd'
                d='M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z'
                clipRule='evenodd'
              />
            </svg>
          </button>
        </div>
      </div>

      {/* 下拉选项浮层 */}
      {open && (
        <div
          id={listboxId}
          role='listbox'
          className='absolute left-0 right-0 z-40 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-64 overflow-y-auto'>
          {loading ? (
            <div className='px-3 py-3 text-xs text-gray-400 text-center'>正在加载列表…</div>
          ) : filteredOptions.length > 0 ? (
            <>
              <ul className='py-1'>
                {filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value
                  const isActive = idx === activeIndex
                  return (
                    <li
                      key={opt.value}
                      role='option'
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onMouseDown={e => {
                        // 使用 onMouseDown 抢在输入框 onBlur 前完成选中
                        e.preventDefault()
                        handleSelect(opt)
                      }}
                      className={`px-3 py-2 cursor-pointer transition-colors flex items-start justify-between gap-2 ${
                        isActive ? 'bg-amber-50' : 'hover:bg-gray-50'
                      }`}>
                      <div className='min-w-0 flex-1'>
                        <div className='flex items-center gap-1.5 flex-wrap'>
                          <span className='text-sm font-medium text-gray-900 truncate'>
                            {opt.label || opt.value}
                          </span>
                          {opt.badge && (
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold rounded ${
                                opt.badgeClass || 'bg-gray-100 text-gray-600'
                              }`}>
                              {opt.badge}
                            </span>
                          )}
                        </div>
                        {opt.sublabel && (
                          <div className='text-xs text-gray-500 whitespace-normal break-words leading-snug mt-0.5'>
                            {opt.sublabel}
                          </div>
                        )}
                      </div>
                      {isSelected && (
                        <span className='text-amber-600 text-xs font-bold shrink-0 mt-0.5'>✓</span>
                      )}
                    </li>
                  )
                })}
              </ul>
              <div className='px-3 py-1.5 border-t border-gray-100 text-[11px] text-gray-400 bg-gray-50/70 sticky bottom-0'>
                共 {filteredOptions.length} 项可选，输入关键词可实时搜索
              </div>
            </>
          ) : (
            <div className='px-3 py-3 text-xs text-gray-500 text-center'>
              {value && allowCustom ? (
                <span>
                  未找到匹配的已有项，可直接提交使用当前输入值：
                  <strong className='text-gray-800 ml-1'>{value}</strong>
                </span>
              ) : (
                emptyText
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
