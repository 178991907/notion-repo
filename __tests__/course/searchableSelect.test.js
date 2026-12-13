/**
 * 后台可搜索下拉选择框组件单元测试
 */
import React, { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import SearchableSelect from '@/components/admin/SearchableSelect'

const SAMPLE_OPTIONS = [
  {
    value: 'test-course-001',
    label: 'test-course-001',
    sublabel: '1 节 · ¥99 · 自然拼读验收课',
    badge: '单独售卖',
    keywords: 'test-course-001 自然拼读验收课 ¥99'
  },
  {
    value: 'ai-camp-002',
    label: 'ai-camp-002',
    sublabel: '6 节 · ¥299 · AI 编程实战营',
    badge: 'VIP免费',
    keywords: 'ai-camp-002 AI 编程实战营 ¥299'
  }
]

function Wrapper({ initialValue = '' }) {
  const [val, setVal] = useState(initialValue)
  return (
    <SearchableSelect
      placeholder='选择或搜索课程 ID'
      value={val}
      onChange={setVal}
      options={SAMPLE_OPTIONS}
    />
  )
}

describe('SearchableSelect 下拉选择与关键词搜索', () => {
  it('点击输入框直接展示全部已有选项，点击选项即可回填', () => {
    render(<Wrapper />)
    const input = screen.getByPlaceholderText('选择或搜索课程 ID')
    fireEvent.focus(input)

    expect(screen.getByRole('listbox')).toBeInTheDocument()
    expect(screen.getByText('test-course-001')).toBeInTheDocument()
    expect(screen.getByText('ai-camp-002')).toBeInTheDocument()

    // 使用 mouseDown 模拟真实鼠标点选下拉项
    fireEvent.mouseDown(screen.getByText('ai-camp-002'))
    expect(input.value).toBe('ai-camp-002')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('支持按课程标题或 ID 关键词实时搜索筛选', () => {
    render(<Wrapper />)
    const input = screen.getByPlaceholderText('选择或搜索课程 ID')
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '自然拼读' } })

    expect(screen.getByText('test-course-001')).toBeInTheDocument()
    expect(screen.queryByText('ai-camp-002')).not.toBeInTheDocument()
  })

  it('已选中某项后再次点击输入框仍可展示全部选项以便改选', () => {
    render(<Wrapper initialValue='test-course-001' />)
    const input = screen.getByPlaceholderText('选择或搜索课程 ID')
    fireEvent.focus(input)

    expect(screen.getByText('test-course-001')).toBeInTheDocument()
    expect(screen.getByText('ai-camp-002')).toBeInTheDocument()
  })

  it('支持手动输入不在已有列表中的新值并给出友好提示', () => {
    render(<Wrapper />)
    const input = screen.getByPlaceholderText('选择或搜索课程 ID')
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'new-course-999' } })

    expect(screen.getByText(/未找到匹配的已有项/)).toBeInTheDocument()
    expect(screen.getByText('new-course-999')).toBeInTheDocument()
  })
})
